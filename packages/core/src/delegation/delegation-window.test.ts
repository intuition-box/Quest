// @vitest-environment node
import { stringToHex, type Address, type Hex, type PublicClient } from "viem";
import { describe, expect, it } from "vitest";

import {
  questPhase,
  readDelegationWindow,
  windowStatus,
  type DelegationWindow,
} from "./delegation-window";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";

// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: 13579,
  multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
  enforcer: "0x5555555555555555555555555555555555555555",
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const ADMIN: Address = "0x1111111111111111111111111111111111111111";
const DELISTED: Address = "0x2222222222222222222222222222222222222222";
const START = 1_796_688_000;
const END = 1_797_292_799;
const DAY = 86_400n;

/**
 * The chain at the network boundary: the vault computes ids by hashing its
 * inputs' text (a stand-in for keccak), knows which terms exist, and reports
 * shares; the enforcer lists `ADMIN` only.
 */
function chain({ held, created }: { held: Set<string>; created: Set<string> }) {
  const reads: string[] = [];
  const client = {
    readContract: async ({
      address,
      functionName,
      args,
    }: {
      address: Address;
      functionName: string;
      args: unknown[];
    }) => {
      reads.push(functionName);
      switch (functionName) {
        case "getBondingCurveConfig":
          return { registry: ADMIN, defaultCurveId: 1n };
        case "isAdmin":
          if (address !== CONFIG.enforcer)
            throw new Error(`unexpected isAdmin read on ${address}`);
          return args[0] === ADMIN;
        case "calculateAtomId":
          return `atom:${args[0] as string}`;
        case "calculateTripleId":
          return `triple:${(args as string[]).join("|")}`;
        case "isTermCreated":
          return created.has(args[0] as string);
        case "getShares":
          // getShares(account, term, curve): only the default curve
          if (args[2] !== 1n)
            throw new Error(`unexpected curve ${String(args[2])}`);
          return held.has(`${args[0] as string}@${args[1] as string}`)
            ? 7n
            : 0n;
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    },
  } as unknown as Pick<PublicClient, "readContract">; // only readContract is reached
  return { client, reads };
}

const tripleOf = (predicate: Hex, text: string) =>
  `triple:${QUEST}|${predicate}|atom:${stringToHex(text)}`;

describe("readDelegationWindow: the window from admin-held timestamp atoms, checked on chain (ADRs 0002, 0005)", () => {
  const startTriple = tripleOf(CONFIG.startsOnId, String(START));
  const endTriple = tripleOf(CONFIG.endsOnId, String(END));
  const candidates = {
    startsOn: [{ timestamp: String(START), admin: ADMIN, seconds: START }],
    endsOn: [{ timestamp: String(END), admin: ADMIN, seconds: END }],
  };

  it("opens at start + 3 days and closes at end − 1 day, with the witnesses the args carry", async () => {
    const { client } = chain({
      created: new Set([startTriple, endTriple]),
      held: new Set([`${ADMIN}@${startTriple}`, `${ADMIN}@${endTriple}`]),
    });
    expect(
      await readDelegationWindow(client, {
        config: CONFIG,
        questId: QUEST,
        candidates,
      }),
    ).toEqual({
      kind: "scheduled",
      start: BigInt(START),
      end: BigInt(END),
      opensAt: BigInt(START) + 3n * DAY,
      closesAt: BigInt(END) - DAY,
      startsOn: { timestamp: String(START), admin: ADMIN },
      endsOn: { timestamp: String(END), admin: ADMIN },
    });
  });

  it("takes the latest candidate that verifies, skipping a delisted admin and an unheld triple", async () => {
    const later = String(START + 86_400);
    const laterTriple = tripleOf(CONFIG.startsOnId, later);
    const { client } = chain({
      created: new Set([startTriple, endTriple, laterTriple]),
      held: new Set([
        `${ADMIN}@${startTriple}`,
        `${ADMIN}@${endTriple}`,
        `${DELISTED}@${laterTriple}`,
      ]),
    });
    const window = await readDelegationWindow(client, {
      config: CONFIG,
      questId: QUEST,
      candidates: {
        startsOn: [
          { timestamp: later, admin: DELISTED, seconds: START + 86_400 },
          { timestamp: later, admin: ADMIN, seconds: START + 86_400 },
          ...candidates.startsOn,
        ],
        endsOn: candidates.endsOn,
      },
    });
    expect(window.kind === "scheduled" && window.startsOn).toEqual({
      timestamp: String(START),
      admin: ADMIN,
    });
  });

  it("is unscheduled when a date has no verified holder: IPFS dates, triple not created, shares gone", async () => {
    const { client } = chain({
      created: new Set([startTriple]),
      held: new Set([`${ADMIN}@${startTriple}`]),
    });
    expect(
      await readDelegationWindow(client, {
        config: CONFIG,
        questId: QUEST,
        candidates,
      }),
    ).toEqual({
      kind: "unscheduled",
    });
    const none = chain({ created: new Set(), held: new Set() });
    expect(
      await readDelegationWindow(none.client, {
        config: CONFIG,
        questId: QUEST,
        candidates: { startsOn: [], endsOn: [] },
      }),
    ).toEqual({ kind: "unscheduled" });
    expect(none.reads).toEqual([]);
  });
});

describe("windowStatus: the enforcer’s inequality, start + 3 days ≤ now ≤ end − 1 day", () => {
  const window: DelegationWindow = {
    kind: "scheduled",
    start: 1000n,
    end: 1000n + 7n * DAY,
    opensAt: 1000n + 3n * DAY,
    closesAt: 1000n + 6n * DAY,
    startsOn: { timestamp: "1000", admin: ADMIN },
    endsOn: { timestamp: String(1000n + 7n * DAY), admin: ADMIN },
  };

  it.each([
    [999n, "not-open"],
    [1000n + 3n * DAY - 1n, "not-open"],
    [1000n + 3n * DAY, "open"],
    [1000n + 6n * DAY, "open"],
    [1000n + 6n * DAY + 1n, "closed"],
  ] as const)("at %s is %s", (now, status) => {
    expect(windowStatus(window, now)).toBe(status);
  });

  it("is unscheduled without a schedule", () => {
    expect(windowStatus({ kind: "unscheduled" }, 5n)).toBe("unscheduled");
  });
});

describe('questPhase: owners, then delegates, then the owners’ last day (spec/plan/delegate-phase.md "Flow" 1)', () => {
  const quest = { start: BigInt(START), end: BigInt(END) };

  it("follows the enforcer’s inclusive window bounds", () => {
    expect(questPhase(quest, BigInt(START) - 1n)).toBe("not-started");
    expect(questPhase(quest, BigInt(START))).toBe("owners");
    expect(questPhase(quest, BigInt(START) + 3n * DAY - 1n)).toBe("owners");
    expect(questPhase(quest, BigInt(START) + 3n * DAY)).toBe("delegates");
    expect(questPhase(quest, BigInt(END) - DAY)).toBe("delegates");
    expect(questPhase(quest, BigInt(END) - DAY + 1n)).toBe("last-day");
    expect(questPhase(quest, BigInt(END))).toBe("last-day");
    expect(questPhase(quest, BigInt(END) + 1n)).toBe("ended");
  });
});
