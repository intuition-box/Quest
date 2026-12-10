import { getAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import {
  readAdminBacking,
  membersOfClaims,
  readEntries,
  readMembershipClaims,
  readQuest,
  readDelegationEvents,
  readSharesAndPrices,
  type ChainReader,
} from "./resolution-reads";

const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const MV = addr(0xaa);

type Call = { functionName: string; args: readonly unknown[] };

/** A chain whose vault holds `shares[account:term]` and `prices[term]`, answering multicalls at `block` only. */
function fakeVault(
  block: bigint,
  shares: Record<string, bigint>,
  prices: Record<string, bigint>,
) {
  const seen: Array<{ blockNumber?: bigint; calls: number }> = [];
  const reader: ChainReader = {
    multicall: (async ({
      contracts,
      blockNumber,
    }: {
      contracts: Call[];
      blockNumber?: bigint;
    }) => {
      seen.push({ blockNumber, calls: contracts.length });
      if (blockNumber !== block)
        throw new Error(`read at ${blockNumber}, not ${block}`);
      return contracts.map((c) =>
        c.functionName === "getShares"
          ? (shares[
              `${(c.args[0] as string).toLowerCase()}:${String(c.args[1])}`
            ] ?? 0n)
          : (prices[c.args[0] as string] ?? 0n),
      );
    }) as unknown as ChainReader["multicall"],
    getLogs: (async () => []) as unknown as ChainReader["getLogs"],
  };
  return { reader, seen };
}

describe("readSharesAndPrices", () => {
  it("reads every account and term at the snapshot block, in chunks", async () => {
    const A = addr(1);
    const B = addr(2);
    const { reader, seen } = fakeVault(
      77n,
      {
        [`${A.toLowerCase()}:${id(1)}`]: 5n,
        [`${B.toLowerCase()}:${id(2)}`]: 9n,
      },
      { [id(1)]: 10n, [id(2)]: 20n },
    );
    const out = await readSharesAndPrices(reader, {
      multivault: MV,
      accounts: [A, B],
      termIds: [id(1), id(2)],
      curveId: 1n,
      block: 77n,
      chunk: 3,
    });
    expect(out.shares.filter((s) => s.shares > 0n)).toEqual([
      { account: A, termId: id(1), shares: 5n },
      { account: B, termId: id(2), shares: 9n },
    ]);
    expect(out.prices).toEqual({ [id(1)]: 10n, [id(2)]: 20n });
    expect(seen.every((s) => s.blockNumber === 77n)).toBe(true);
    expect(seen.length).toBeGreaterThan(1);
  });
});

describe("readAdminBacking", () => {
  it("lists the claims an admin holds shares on at the snapshot block", async () => {
    const admin = addr(0xad);
    const { reader } = fakeVault(
      9n,
      { [`${admin.toLowerCase()}:${id(1)}`]: 1n },
      {},
    );
    expect(
      await readAdminBacking(reader, {
        multivault: MV,
        admins: [admin],
        claimIds: [id(1), id(2)],
        curveId: 1n,
        block: 9n,
      }),
    ).toEqual([id(1)]);
  });
});

describe("readDelegationEvents", () => {
  it("scans the range in chunks and decodes the three event kinds", async () => {
    const ranges: Array<[bigint, bigint]> = [];
    const reader: ChainReader = {
      multicall: (async () => []) as unknown as ChainReader["multicall"],
      getLogs: (async (p: {
        event: { name: string };
        fromBlock: bigint;
        toBlock: bigint;
      }) => {
        if (p.event.name === "DelegationUsed")
          ranges.push([p.fromBlock, p.toBlock]);
        const first = p.fromBlock === 100n;
        if (!first) return [];
        const base = { transactionHash: id(7), blockNumber: 120n };
        if (p.event.name === "DelegationUsed")
          return [
            {
              ...base,
              args: {
                delegationManager: addr(0xd0),
                wallet: addr(1),
                redeemer: addr(0xde),
              },
            },
          ];
        if (p.event.name === "RedeemedDelegation")
          return [
            {
              ...base,
              args: { rootDelegator: addr(0x101), redeemer: addr(0xde) },
            },
          ];
        return [
          {
            ...base,
            args: {
              sender: addr(0x101),
              receiver: addr(1),
              termId: id(5),
              shares: 3n,
              assets: 4n,
            },
          },
        ];
      }) as unknown as ChainReader["getLogs"],
    };
    const ev = await readDelegationEvents(reader, {
      multivault: MV,
      enforcer: addr(0xee),
      delegationManager: addr(0xd0),
      questId: id(9),
      votingAccounts: [addr(0x101)],
      fromBlock: 100n,
      toBlock: 250n,
      chunk: 100n,
    });
    expect(ranges).toEqual([
      [100n, 199n],
      [200n, 250n],
    ]);
    expect(ev.used).toEqual([
      { txHash: id(7), delegationManager: addr(0xd0), wallet: addr(1) },
    ]);
    expect(ev.redeemed).toEqual([
      { txHash: id(7), rootDelegator: addr(0x101), redeemer: addr(0xde) },
    ]);
    expect(ev.deposits).toEqual([
      {
        txHash: id(7),
        blockNumber: 120n,
        sender: addr(0x101),
        receiver: addr(1),
        termId: id(5),
        shares: 3n,
        assets: 4n,
      },
    ]);
  });

  it("reads nothing when no member has a voting account to look for", async () => {
    const reader: ChainReader = {
      multicall: (async () => []) as unknown as ChainReader["multicall"],
      getLogs: (async () => {
        throw new Error("no read expected");
      }) as unknown as ChainReader["getLogs"],
    };
    const ev = await readDelegationEvents(reader, {
      multivault: MV,
      enforcer: addr(0xee),
      delegationManager: addr(0xd0),
      questId: id(9),
      votingAccounts: [],
      fromBlock: 1n,
      toBlock: 2n,
    });
    expect(ev).toEqual({ used: [], redeemed: [], deposits: [] });
  });
});

describe("indexer reads", () => {
  const respond = (data: unknown) => async () => data;

  it("reads the entries created by the snapshot time, with their counter-triples", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const entries = await readEntries(
      async (_q, vars) => {
        seen.push(vars);
        return {
          triples: [
            {
              term_id: id(1),
              counter_term_id: id(2),
              subject: { term_id: id(3), label: "E" },
            },
            { term_id: id(4), counter_term_id: id(5), subject: null },
          ],
        };
      },
      { questId: id(9), before: "2026-12-09T00:00:00.000Z" },
    );
    expect(entries).toEqual([
      { tripleId: id(1), counterId: id(2), entryId: id(3), label: "E" },
    ]);
    expect(seen[0]).toMatchObject({
      questId: id(9),
      before: "2026-12-09T00:00:00.000Z",
    });
  });

  it("refuses a read that may have been cut at the limit", async () => {
    const row = {
      term_id: id(1),
      counter_term_id: id(2),
      subject: { term_id: id(3), label: null },
    };
    await expect(
      readEntries(respond({ triples: Array(1000).fill(row) }), {
        questId: id(9),
        before: "x",
      }),
    ).rejects.toThrow(/paginate/);
  });

  it("keeps membership claims whose subject is an address", async () => {
    const claims = await readMembershipClaims(
      respond({
        triples: [
          { term_id: id(1), subject: { data: addr(7).toLowerCase() } },
          { term_id: id(2), subject: { data: "ipfs://x" } },
          { term_id: id(3), subject: null },
        ],
      }),
    );
    expect(claims).toEqual([{ termId: id(1), account: addr(7) }]);
  });

  it("reads the quest label and its schedule triples, and fails on an unknown quest", async () => {
    const quest = await readQuest(
      respond({ atom: { label: "Q", as_subject_triples: [] } }),
      { questId: id(9), admins: [], curveId: 1n },
    );
    expect(quest).toEqual({ label: "Q", schedule: [] });
    await expect(
      readQuest(respond({ atom: null }), {
        questId: id(9),
        admins: [],
        curveId: 1n,
      }),
    ).rejects.toThrow(/No atom/);
  });
});

describe("membersOfClaims (the app member rule)", () => {
  const claim = (data: string | null, backers: number) => ({
    subject: data === null ? null : { data },
    positions: Array.from({ length: backers }, () => ({
      account_id: "0xadmin",
    })),
  });

  it("keeps accounts an admin backs, once, checksummed", () => {
    const a = addr(0xa1);
    const b = addr(0xb2);
    expect(
      membersOfClaims([
        claim(a.toLowerCase(), 1),
        claim(a, 2),
        claim(b, 0),
        claim(null, 1),
        claim("not an address", 1),
      ]),
    ).toEqual([a]);
  });
});
