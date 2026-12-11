import { getAddress, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { GraphqlRequest } from "../quests/schedule";
import {
  readDelegateShares,
  readQuestSnapshot,
  signalQuestData,
  type SnapshotClient,
} from "./signal-snapshot";

const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const MV = addr(0xaa);
const ADMIN = addr(0xad);
const M1 = addr(1);
const M2 = addr(2);
const D1 = addr(3);

// the chain: block n is mined at 1_000_000 + 10 n; the latest block is 1000
const T0 = 1_000_000;
const BLOCK_TIME = 10;
const LATEST = 1000n;

/** Entries of the quest: A is triple 10 / counter 11, B is 20 / 21. */
const entries = [
  {
    term_id: id(10),
    counter_term_id: id(11),
    subject: { term_id: id(100), label: "Entry A" },
  },
  {
    term_id: id(20),
    counter_term_id: id(21),
    subject: { term_id: id(200), label: "Entry B" },
  },
];
const claims = [
  { termId: id(901), account: M1 },
  { termId: id(902), account: M2 },
];

/** The vault at the snapshot: who holds what; the admin backs only M1's claim. */
const holdings: Record<string, bigint> = {
  [`${ADMIN}:${id(901)}`.toLowerCase()]: 1n,
  [`${M1}:${id(10)}`.toLowerCase()]: 4n * 10n ** 18n,
  [`${M2}:${id(21)}`.toLowerCase()]: 5n * 10n ** 18n, // M2 is not backed: not a member
  [`${D1}:${id(10)}`.toLowerCase()]: 1n * 10n ** 18n,
  [`${D1}:${id(21)}`.toLowerCase()]: 3n * 10n ** 18n,
};

function fakeChain() {
  const multicalls: Array<{ blockNumber?: bigint; calls: number }> = [];
  const getBlock = vi.fn<
    (call: { blockNumber: bigint }) => Promise<{ timestamp: bigint }>
  >(async ({ blockNumber }) => ({
    timestamp: BigInt(T0) + blockNumber * BigInt(BLOCK_TIME),
  }));
  const client = {
    getBlockNumber: async () => LATEST,
    getBlock,
    multicall: async ({
      contracts,
      blockNumber,
    }: {
      contracts: Array<{ functionName: string; args: readonly unknown[] }>;
      blockNumber?: bigint;
    }) => {
      multicalls.push({ blockNumber, calls: contracts.length });
      return contracts.map((c) =>
        c.functionName === "getShares"
          ? (holdings[
              `${String(c.args[0])}:${String(c.args[1])}`.toLowerCase()
            ] ?? 0n)
          : 10n ** 18n,
      );
    },
  } as unknown as SnapshotClient;
  return { client, multicalls, getBlock };
}

const gql = vi.fn<GraphqlRequest>(
  async (_query: string, _variables: Record<string, unknown>) => ({
    triples: entries,
  }),
);

const deps = (client: SnapshotClient) => ({
  client,
  gql,
  multivault: MV,
  admins: [ADMIN],
  curveId: 1n,
  deployBlock: 1n,
});

// the quest's end second falls between block 500 and block 501, read as its last millisecond (ADR 0010):
// the snapshot is block 500, the last one at or before it (PR #21 review, finding 4, ADR 0076)
const endDate = new Date(
  (T0 + 500 * BLOCK_TIME + 5) * 1000 + 999,
).toISOString();

describe("readQuestSnapshot: a quest at the last block of its end second (ADR 0076)", () => {
  it("finds the last block at or before the end second, and reads the members and the entries there", async () => {
    const { client, multicalls } = fakeChain();
    const snap = await readQuestSnapshot(
      deps(client),
      { id: id(7), endDate },
      claims,
    );
    expect(snap.block).toBe(500n);
    // the admin backs only M1's claim at that block
    expect(snap.members).toEqual([M1]);
    expect(snap.entries.map((e) => e.entryId)).toEqual([id(100), id(200)]);
    // every chain read is at the snapshot block
    expect(multicalls.length).toBeGreaterThan(0);
    expect(multicalls.every((m) => m.blockNumber === 500n)).toBe(true);
    // the entries are those created by the snapshot time
    expect(gql.mock.calls.at(-1)?.[1]).toMatchObject({
      questId: id(7),
      before: new Date((T0 + 5000) * 1000).toISOString(),
    });
  });

  it("reads a quest that ended before the deployment block at its own end, not at the deployment block (PR #21 review, finding 7)", async () => {
    const { client, multicalls } = fakeChain();
    const snap = await readQuestSnapshot(
      { ...deps(client), deployBlock: 600n },
      { id: id(7), endDate },
      claims,
    );
    expect(snap.block).toBe(500n);
    expect(multicalls.every((m) => m.blockNumber === 500n)).toBe(true);
  });

  it("reads the members shares and every term price in two rounds", async () => {
    const { client, multicalls } = fakeChain();
    const snap = await readQuestSnapshot(
      deps(client),
      { id: id(7), endDate },
      claims,
    );
    // two rounds of two concurrent multicalls (shares, prices): the admin backing, then the members
    expect(multicalls.length).toBe(4);
    expect(
      snap.memberShares.find((s) => s.account === M1 && s.termId === id(10))
        ?.shares,
    ).toBe(4n * 10n ** 18n);
    expect(snap.prices[id(10)]).toBe(10n ** 18n);
  });

  it("refuses a quest whose end the chain has not reached", async () => {
    const { client } = fakeChain();
    const later = new Date((T0 + 5_000_000) * 1000).toISOString();
    await expect(
      readQuestSnapshot(deps(client), { id: id(7), endDate: later }, claims),
    ).rejects.toThrow(/not reached/i);
  });
});

describe("readDelegateShares and signalQuestData: the delegates shares at the same block", () => {
  it("reads the delegates on the quest terms at the snapshot block, in one batch", async () => {
    const { client, multicalls } = fakeChain();
    const snap = await readQuestSnapshot(
      deps(client),
      { id: id(7), endDate },
      claims,
    );
    multicalls.length = 0;
    const shares = await readDelegateShares(deps(client), snap, [D1]);
    // 1 delegate x 4 terms, and the 4 prices, sent together
    expect(multicalls.map((m) => m.blockNumber)).toEqual([500n, 500n]);
    expect(multicalls.reduce((n, m) => n + m.calls, 0)).toBe(8);
    expect(
      shares.filter((s) => s.shares > 0n).map((s) => [s.termId, s.shares]),
    ).toEqual([
      [id(10), 10n ** 18n],
      [id(21), 3n * 10n ** 18n],
    ]);
  });

  it("builds the triples the standings and the signal read, members and delegates merged once", async () => {
    const { client } = fakeChain();
    const snap = await readQuestSnapshot(
      deps(client),
      { id: id(7), endDate },
      claims,
    );
    const shares = await readDelegateShares(deps(client), snap, [D1, M1]);
    const data = signalQuestData({ id: id(7), title: "Q" }, snap, shares);
    expect(data.members).toEqual([M1]);
    const [a, b] = data.triples;
    expect(a.subject).toEqual({ term_id: id(100), label: "Entry A" });
    expect(a.positions.map((p) => p.account_id).sort()).toEqual(
      [D1, M1].sort(),
    );
    expect(b.counter_positions).toEqual([
      { account_id: D1, shares: String(3n * 10n ** 18n) },
    ]);
    expect(a.term?.vaults[0].current_share_price).toBe(String(10n ** 18n));
  });
});
