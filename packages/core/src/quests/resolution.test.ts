import { getAddress, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import {
  MANAGER_VERSIONS,
  buildResolution,
  deriveManagers,
  firstBlockAtOrAfter,
  snapshotBlock,
  matchDelegatedCasts,
  resolutionSchema,
  type DelegatedCast,
  type SnapshotInput,
} from "./resolution";
import { scoreStandings, type StandingsTriple } from "./score-standings";

const E18 = 10n ** 18n;
// checksummed, as the output writes addresses
const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

describe("firstBlockAtOrAfter", () => {
  // block n has timestamp 1000 + 2n
  const chain = {
    latest: 100n,
    timestampOf: async (n: bigint) => 1000 + 2 * Number(n),
  };

  it("finds the first block whose timestamp reaches the target", async () => {
    expect(await firstBlockAtOrAfter(1050, chain)).toBe(25n);
    expect(await firstBlockAtOrAfter(1051, chain)).toBe(26n);
  });

  it("searches below `from` when the target is older than it: a quest that ended before the deployment block (PR #21 review, finding 7)", async () => {
    // block 3 is at 1006, block 2 at 1004
    expect(await firstBlockAtOrAfter(1005, { ...chain, from: 10n })).toBe(3n);
    expect(await firstBlockAtOrAfter(5, { ...chain, from: 10n })).toBe(0n);
    // a target inside the range still searches from `from`
    expect(await firstBlockAtOrAfter(1050, { ...chain, from: 10n })).toBe(25n);
  });

  it("answers null while the target is after the latest block", async () => {
    expect(await firstBlockAtOrAfter(1201, chain)).toBeNull();
    expect(await firstBlockAtOrAfter(1200, chain)).toBe(100n);
  });
});

describe("snapshotBlock: the last block at or before the end second (PR #21 review, finding 4)", () => {
  // block n has timestamp 1000 + 2n
  const chain = {
    latest: 100n,
    timestampOf: async (n: bigint) => 1000 + 2 * Number(n),
  };

  it("is the last block whose timestamp is at or before the end second: no block after the end is read", async () => {
    // block 25 is at 1050, block 26 at 1052
    expect(await snapshotBlock(1050, chain)).toBe(25n);
    expect(await snapshotBlock(1051, chain)).toBe(25n);
  });

  it("is null while no block is after the end second: a later block could still share it", async () => {
    expect(await snapshotBlock(1200, chain)).toBeNull();
    expect(await snapshotBlock(1199, chain)).toBe(99n);
  });
});

describe("matchDelegatedCasts", () => {
  const DM = addr(0xd0);
  const member = addr(1);
  const va = addr(0x101);
  const memberManager = addr(0x201);
  // the delegate is a member too: its wallet and its delegation managers v1 and v2
  const delegate = addr(0xde);
  const delegateV1 = addr(0x2de);
  const delegateV2 = addr(0x3de);
  const t1 = id(0xa1);
  const tx = id(0x77);
  const base = {
    delegationManager: DM,
    members: [
      { address: member, votingAccount: va },
      { address: delegate, votingAccount: addr(0x1de) },
    ],
    managers: [
      { wallet: member, manager: memberManager },
      { wallet: delegate, manager: delegateV1 },
      { wallet: delegate, manager: delegateV2 },
    ],
    questTermIds: [t1],
    redeemed: [{ txHash: tx, rootDelegator: va, redeemer: delegateV1 }],
    used: [{ txHash: tx, delegationManager: DM, wallet: member }],
    deposits: [
      {
        txHash: tx,
        blockNumber: 50n,
        sender: va,
        receiver: member,
        termId: t1,
        shares: 3n,
        assets: 4n,
      },
    ],
  };
  const redeemedBy = (redeemer: Address) => ({
    ...base,
    redeemed: [{ txHash: tx, rootDelegator: va, redeemer }],
  });

  it("credits a cast redeemed by a delegate DM v1 to the wallet behind it", () => {
    expect(matchDelegatedCasts(base)).toEqual([
      {
        member,
        delegate,
        txHash: tx,
        blockNumber: 50n,
        termId: t1,
        shares: 3n,
        assets: 4n,
      },
    ]);
  });

  it("credits a cast redeemed by a delegate DM v2 to the same wallet (ADR 0036)", () => {
    expect(
      matchDelegatedCasts(redeemedBy(delegateV2)).map((c) => c.delegate),
    ).toEqual([delegate]);
  });

  it("leaves out the owner's own vote: the manager link redeemed by the owner's own DM", () => {
    // even beside a DelegationUsed for the member in the same transaction, which an own vote does not emit
    expect(matchDelegatedCasts(redeemedBy(memberManager))).toEqual([]);
  });

  it("keeps a cast whose redeemer maps to no known wallet, attributed by its address", () => {
    const stranger = addr(0x5e);
    expect(
      matchDelegatedCasts(redeemedBy(stranger)).map((c) => c.delegate),
    ).toEqual([stranger]);
  });

  it("ignores a DelegationUsed emitted under another DelegationManager (a forged event)", () => {
    expect(
      matchDelegatedCasts({
        ...base,
        used: [{ txHash: tx, delegationManager: addr(0xbad), wallet: member }],
      }),
    ).toEqual([]);
  });

  it("ignores a transaction without a redemption rooted in the voting account", () => {
    expect(
      matchDelegatedCasts({
        ...base,
        redeemed: [
          { txHash: tx, rootDelegator: addr(0x999), redeemer: delegateV1 },
        ],
      }),
    ).toEqual([]);
  });

  it("ignores deposits on other terms and deposits paid by someone else", () => {
    expect(matchDelegatedCasts({ ...base, questTermIds: [id(0xff)] })).toEqual(
      [],
    );
    expect(
      matchDelegatedCasts({
        ...base,
        deposits: [{ ...base.deposits[0], sender: addr(5) }],
      }),
    ).toEqual([]);
    expect(
      matchDelegatedCasts({
        ...base,
        deposits: [{ ...base.deposits[0], receiver: addr(5) }],
      }),
    ).toEqual([]);
  });

  it("compares addresses and ids whatever their case", () => {
    const upper = (a: string) => a.toUpperCase().replace("0X", "0x") as Address;
    expect(
      matchDelegatedCasts({
        ...base,
        managers: [{ wallet: delegate, manager: upper(delegateV1) }],
        redeemed: [
          { txHash: tx, rootDelegator: upper(va), redeemer: delegateV1 },
        ],
        deposits: [{ ...base.deposits[0], sender: upper(va) }],
      }),
    ).toEqual([expect.objectContaining({ delegate })]);
  });
});

describe("deriveManagers", () => {
  // pinned by delegation-manager.test.ts (ADR 0036)
  const W1: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
  const W2: Address = "0x0b1754E829c428aA90b29a6aAf1f5E1E444Cd827";

  it("lists the DMs v1..MANAGER_VERSIONS of each wallet", async () => {
    const managers = await deriveManagers(13579, [W1, W2]);
    expect(managers).toHaveLength(2 * MANAGER_VERSIONS);
    expect(managers).toContainEqual({
      wallet: W1,
      manager: "0x9FC89E5804E90d7441150485919A6001657fA9d4",
    });
    expect(managers).toContainEqual({
      wallet: W2,
      manager: "0x46235a2Fe2c8c3E4414aDBDe0d5Cf161c624f76f",
    });
    expect(new Set(managers.map((m) => m.manager)).size).toBe(
      2 * MANAGER_VERSIONS,
    );
  });
});

describe("buildResolution", () => {
  const A = addr(0xa1);
  const B = addr(0xb2);
  const STRANGER = addr(0x5e);
  const entries = [1, 2, 3].map((n) => ({
    tripleId: id(0x10 + n),
    counterId: id(0x20 + n),
    entryId: id(0x30 + n),
    label: `Entry ${n}`,
  }));
  const input: SnapshotInput = {
    chainId: 13579,
    multivault: addr(0xaa),
    curveId: 1n,
    quest: { id: id(0x99), label: "A quest" },
    snapshot: {
      block: 500n,
      timestamp: 1_800_000_002,
      questEnd: 1_800_000_000,
      provisional: false,
    },
    members: [
      { address: A, votingAccount: addr(0x1a) },
      { address: B, votingAccount: addr(0x1b) },
    ],
    entries,
    prices: Object.fromEntries(
      entries.flatMap((e) => [
        [e.tripleId, E18],
        [e.counterId, E18],
      ]),
    ),
    shares: [
      { account: A, termId: entries[0].tripleId, shares: 10n * E18 },
      { account: A, termId: entries[1].tripleId, shares: 10n * E18 },
      { account: A, termId: entries[2].counterId, shares: 20n * E18 },
      { account: B, termId: entries[0].tripleId, shares: 5n * E18 },
      // not a member: counts for nothing
      { account: STRANGER, termId: entries[1].tripleId, shares: 1000n * E18 },
      // a member's empty position is no position
      { account: B, termId: entries[1].tripleId, shares: 0n },
    ],
    casts: [],
  };

  it("computes the standings with the app formula, members only", () => {
    const out = buildResolution(input);
    const rows: StandingsTriple[] = [
      {
        term_id: entries[0].tripleId,
        subject: { term_id: entries[0].entryId, label: "Entry 1" },
        term: price(),
        counter_term: price(),
        positions: [pos(A, 10n), pos(B, 5n)],
        counter_positions: [],
      },
      {
        term_id: entries[1].tripleId,
        subject: { term_id: entries[1].entryId, label: "Entry 2" },
        term: price(),
        counter_term: price(),
        positions: [pos(A, 10n)],
        counter_positions: [],
      },
      {
        term_id: entries[2].tripleId,
        subject: { term_id: entries[2].entryId, label: "Entry 3" },
        term: price(),
        counter_term: price(),
        positions: [],
        counter_positions: [pos(A, 20n)],
      },
    ];
    const app = scoreStandings(rows);
    expect(
      out.standings.map((s) => [
        s.tripleId,
        s.rank,
        s.score,
        s.net,
        s.split,
        s.voters,
      ]),
    ).toEqual(
      app.standings.map((s) => [
        s.tripleId,
        s.rank,
        s.score,
        s.net,
        s.split,
        s.voters,
      ]),
    );
    expect(out.standings[0].memberFor).toBe(String(15n * E18));
    expect(out.memberVoters).toBe(2);
  });

  it("lists the top 3 and the AGAINST position of a member", () => {
    const out = buildResolution(input);
    expect(out.top3.map((t) => t.entryId)).toEqual([
      entries[0].entryId,
      entries[1].entryId,
    ]);
    const a = out.members.find((m) => m.address === A)!;
    expect(a.positions.map((p) => [p.entryId, p.side, p.shares])).toEqual([
      [entries[0].entryId, "FOR", String(10n * E18)],
      [entries[1].entryId, "FOR", String(10n * E18)],
      [entries[2].entryId, "AGAINST", String(20n * E18)],
    ]);
    expect(out.members.map((m) => m.address)).toEqual([A, B]);
  });

  it("shows the part of a position a delegate cast, capped at what is still held", () => {
    const cast = (
      shares: bigint,
      delegate: Address,
      tx: number,
    ): DelegatedCast => ({
      member: A,
      delegate,
      txHash: id(tx),
      blockNumber: BigInt(tx),
      termId: entries[0].tripleId,
      shares,
      assets: shares,
    });
    const out = buildResolution({
      ...input,
      casts: [cast(4n * E18, addr(0xd1), 7), cast(3n * E18, addr(0xd2), 8)],
    });
    const p = out.members.find((m) => m.address === A)!.positions[0];
    expect(p.delegated?.shares).toBe(String(7n * E18));
    expect(p.delegated?.amount).toBe(String(7n * E18));
    expect(p.delegated?.casts.map((c) => c.delegate)).toEqual([
      addr(0xd1),
      addr(0xd2),
    ]);
    // the owner kept 3: the delegated part cannot exceed what is held now
    const less = buildResolution({
      ...input,
      casts: [cast(40n * E18, addr(0xd1), 7)],
    });
    expect(
      less.members.find((m) => m.address === A)!.positions[0].delegated?.shares,
    ).toBe(String(10n * E18));
    // a position nobody cast on has no delegated part
    expect(
      out.members.find((m) => m.address === B)!.positions[0].delegated,
    ).toBeNull();
  });

  it("writes JSON the schema accepts, bigints as decimal strings", () => {
    const out = buildResolution(input);
    const json = JSON.parse(JSON.stringify(out));
    expect(resolutionSchema.parse(json)).toEqual(json);
    expect(json.snapshot).toEqual({
      block: "500",
      timestamp: 1_800_000_002,
      time: "2027-01-15T08:00:02.000Z",
      questEnd: 1_800_000_000,
      provisional: false,
    });
  });
});

const price = () => ({ vaults: [{ current_share_price: String(E18) }] });
const pos = (account: Address, tokens: bigint) => ({
  account_id: account,
  shares: String(tokens * E18),
});
