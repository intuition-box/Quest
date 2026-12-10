// @vitest-environment node
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { describe, expect, it, vi } from "vitest";

import { isBlocked, readCounterStakes, readSides } from "./counter-stake";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";

// Placeholders, never real ids.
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
const E1: Hex = `0x${"e1".repeat(32)}`;
const E2: Hex = `0x${"e2".repeat(32)}`;
/** FOR (the triple) and AGAINST (its counter-triple) of entries 1 and 2. */
const [F1, K1, F2, K2] = (["f1", "c1", "f2", "c2"] as const).map(
  (n): Hex => `0x${n.repeat(32)}`,
);
const UNKNOWN: Hex = `0x${"99".repeat(32)}`;
const OWNER: Address = getAddress(`0x${"aa".repeat(20)}`);
const CURVE = 7n;

const entryOf = (t: Hex): Hex | undefined =>
  ({ [F1]: E1, [K1]: E1, [F2]: E2 })[t];

/** The vault at the network boundary: the triples of the quest's entries and the shares `held` keys `owner:term`. */
function vault(held: Record<string, bigint> = {}) {
  const readContract = vi.fn<
    (call: {
      functionName: string;
      args: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ functionName, args }) => {
    switch (functionName) {
      case "calculateTripleId":
        // (entry, best of, quest): only the quest's entry claims
        if (args[1] !== CONFIG.bestOfId || args[2] !== QUEST)
          throw new Error(`unexpected claim on ${String(args[2])}`);
        return args[0] === E1 ? F1 : F2;
      case "getCounterIdFromTripleId":
        return args[0] === F1 ? K1 : K2;
      case "getShares":
        // getShares(account, term, curve): only the default curve
        if (args[2] !== CURVE)
          throw new Error(`unexpected curve ${String(args[2])}`);
        return held[`${args[0] as string}:${args[1] as string}`] ?? 0n;
      default:
        throw new Error(`unexpected read ${functionName}`);
    }
  });
  return {
    client: { readContract } as unknown as Pick<PublicClient, "readContract">,
    readContract,
  }; // only readContract is reached
}

const stakesFor = async (held: Record<string, bigint>, terms: Hex[]) => {
  const { client } = vault(held);
  const sides = await readSides(client, {
    config: CONFIG,
    questId: QUEST,
    entryOf,
    termIds: terms,
  });
  return readCounterStakes(client, {
    multivault: CONFIG.multivault,
    curveId: CURVE,
    sides,
    owner: OWNER,
    terms,
  });
};

describe("counter stakes: no deposit for a wallet on the side opposite its position (MultiVault_HasCounterStake)", () => {
  it("reports a FOR line the wallet holds AGAINST on, typed with the side it holds", async () => {
    expect(await stakesFor({ [`${OWNER}:${K1}`]: 5n }, [F1, F2])).toEqual([
      { owner: OWNER, termId: F1, entryId: E1, holds: "against" },
    ]);
  });

  it("reports an AGAINST line the wallet holds FOR on", async () => {
    expect(await stakesFor({ [`${OWNER}:${F1}`]: 5n }, [K1])).toEqual([
      { owner: OWNER, termId: K1, entryId: E1, holds: "for" },
    ]);
  });

  it("reports nothing when the wallet holds no opposite share, nor for a term with no known entry", async () => {
    expect(await stakesFor({ [`${OWNER}:${F1}`]: 5n }, [F1, UNKNOWN])).toEqual(
      [],
    );
  });

  it("reads each term’s sides once", async () => {
    const { client, readContract } = vault();
    await readSides(client, {
      config: CONFIG,
      questId: QUEST,
      entryOf,
      termIds: [F1, F1],
    });
    expect(
      readContract.mock.calls.filter(
        ([c]) => c.functionName === "calculateTripleId",
      ),
    ).toHaveLength(1);
  });

  it("names a blocked line whatever the case of its hex", () => {
    const stakes = [
      { owner: OWNER, termId: F1, entryId: E1, holds: "against" as const },
    ];
    expect(isBlocked(stakes, F1.toUpperCase().replace("0X", "0x") as Hex)).toBe(
      true,
    ); // still 0x-hex
    expect(isBlocked(stakes, F2)).toBe(false);
  });
});
