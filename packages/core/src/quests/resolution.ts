import { getAddress, isAddressEqual, type Address, type Hex } from "viem";
import { z } from "zod";

import {
  creditedRedeemer,
  walletOfManager,
  type ManagerOf,
} from "../delegation/manager-attribution";
import {
  scoreStandings,
  wei,
  type Standing,
  type StandingsTriple,
} from "./score-standings";

/**
 * The resolution of a quest (spec/plan/resolution.md, ADRs 0007, 0015, 0022):
 * which block to read, which deposits a delegate cast, and the JSON the
 * script writes. Pure, no network: `scripts/resolve-quest.ts` reads the chain
 * and feeds it, and the winner split is `score-standings.ts`, the app's own.
 */

// ------------------------------------------------------------------ the snapshot block

/**
 * The first block whose timestamp is at or after `target` (unix seconds), by
 * binary search over `timestampOf`, or null while the latest block is older.
 * `from` is where the search starts (default 0), the enforcer's deployment
 * block for a quest: a `target` older than it is searched from block 0, so
 * a quest that ended before the deployment is read at its own end (PR #21
 * review, finding 7).
 */
export async function firstBlockAtOrAfter(
  target: number,
  {
    latest,
    timestampOf,
    from = 0n,
  }: {
    latest: bigint;
    timestampOf: (block: bigint) => Promise<number>;
    from?: bigint;
  },
): Promise<bigint | null> {
  if ((await timestampOf(latest)) < target) return null;
  let lo = from > 0n && (await timestampOf(from)) >= target ? 0n : from;
  let hi = latest;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if ((await timestampOf(mid)) >= target) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}

/**
 * A quest's snapshot block (ADR 0076): the last block whose timestamp is at
 * or before `endSecond`, the quest's last whole second, read after all its
 * transactions; that is `firstBlockAtOrAfter(endSecond + 1) - 1`. Null while
 * no block is after the end second: a later block could still share it.
 */
export async function snapshotBlock(
  endSecond: number,
  chain: {
    latest: bigint;
    timestampOf: (block: bigint) => Promise<number>;
    from?: bigint;
  },
): Promise<bigint | null> {
  const after = await firstBlockAtOrAfter(endSecond + 1, chain);
  if (after === null) return null;
  // block 0 after the end cannot happen for a quest dated on chain; it reads as block 0
  return after > 0n ? after - 1n : 0n;
}

// ------------------------------------------------------------------ delegated casts

// the DA attribution moved to a service the app's vote readers share (code.md, "Layers")
export {
  MANAGER_VERSIONS,
  deriveManagers,
  type ManagerOf,
} from "../delegation/manager-attribution";

/** A deposit a delegate cast for a member: paid by the member's voting account, credited to the member. */
export type DelegatedCast = {
  member: Address;
  /** the wallet behind the DA that redeemed the chain, or the redeemer itself when no known wallet owns it */
  delegate: Address;
  txHash: Hex;
  blockNumber: bigint;
  termId: Hex;
  shares: bigint;
  /** TRUST the voting account paid in, wei */
  assets: bigint;
};

type Redeemed = { txHash: Hex; rootDelegator: Address; redeemer: Address };
type Used = { txHash: Hex; delegationManager: Address; wallet: Address };
type Deposit = {
  txHash: Hex;
  blockNumber: bigint;
  sender: Address;
  receiver: Address;
  termId: Hex;
  shares: bigint;
  assets: bigint;
};

const sameHex = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const isOwnManager = (wallet: Address | undefined, member: Address) =>
  wallet !== undefined && isAddressEqual(wallet, member);

/**
 * The deposits on the quest's terms that a delegate cast, from three event
 * kinds of one transaction (ADR 0008): the canonical DelegationManager's
 * `RedeemedDelegation` rooted in the member's voting account (names the
 * redeemer), the enforcer's `DelegationUsed` under that delegation account for the
 * member's wallet (anyone can emit one under their own address, so only the
 * canonical manager's counts), and the MultiVault's `Deposited` paid by the
 * voting account for the member.
 *
 * The redeemer is a delegation account: the delegate credited is the wallet
 * `managers` maps it to. A redemption by the member's own DA is the member's
 * own vote through the manager link, not a delegated cast
 * (spec/plan/delegation-account.md, "Reading and attribution").
 */
export function matchDelegatedCasts({
  delegationManager,
  members,
  managers,
  questTermIds,
  redeemed,
  used,
  deposits,
}: {
  delegationManager: Address;
  members: ReadonlyArray<{ address: Address; votingAccount: Address }>;
  /** the known DAs of candidate wallets, from `deriveManagers` */
  managers: readonly ManagerOf[];
  questTermIds: readonly Hex[];
  redeemed: readonly Redeemed[];
  used: readonly Used[];
  deposits: readonly Deposit[];
}): DelegatedCast[] {
  const casts: DelegatedCast[] = [];
  for (const d of deposits) {
    if (!questTermIds.some((t) => sameHex(t, d.termId))) continue;
    const member = members.find(
      (m) =>
        isAddressEqual(m.votingAccount, d.sender) &&
        isAddressEqual(m.address, d.receiver),
    );
    if (!member) continue;
    const redemption = redeemed.find(
      (r) =>
        sameHex(r.txHash, d.txHash) &&
        isAddressEqual(r.rootDelegator, member.votingAccount) &&
        !isOwnManager(walletOfManager(managers, r.redeemer), member.address),
    );
    const enforced = used.some(
      (u) =>
        sameHex(u.txHash, d.txHash) &&
        isAddressEqual(u.delegationManager, delegationManager) &&
        isAddressEqual(u.wallet, member.address),
    );
    if (!redemption || !enforced) continue;
    casts.push({
      member: member.address,
      delegate: creditedRedeemer(managers, redemption.redeemer),
      txHash: d.txHash,
      blockNumber: d.blockNumber,
      termId: d.termId,
      shares: d.shares,
      assets: d.assets,
    });
  }
  return casts;
}

// ------------------------------------------------------------------ the output

const hex = z.string().regex(/^0x[0-9a-fA-F]+$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const wei256 = z.string().regex(/^\d+$/);

const castSchema = z.object({
  delegate: address,
  txHash: hex,
  block: wei256,
  shares: wei256,
  /** TRUST the voting account paid in with this cast, wei */
  assets: wei256,
});

const positionSchema = z.object({
  entryId: hex,
  tripleId: hex,
  label: z.string(),
  side: z.enum(["FOR", "AGAINST"]),
  /** the vault side held: the triple for FOR, its counter-triple for AGAINST */
  termId: hex,
  shares: wei256,
  /** value at the snapshot block's share price, wei */
  amount: wei256,
  /** the part cast by delegates, capped at the shares still held; null when none */
  delegated: z
    .object({ shares: wei256, amount: wei256, casts: z.array(castSchema) })
    .nullable(),
});

const standingSchema = z.object({
  rank: z.number().int(),
  tripleId: hex,
  entryId: hex,
  label: z.string(),
  score: z.number(),
  net: z.number(),
  voters: z.number().int(),
  split: z.number(),
  memberFor: wei256,
  memberAgainst: wei256,
  membersFor: z.number().int(),
  membersAgainst: z.number().int(),
});

/** One JSON file per quest (ADR 0022). */
export const resolutionSchema = z.object({
  version: z.literal(1),
  quest: z.object({ id: hex, label: z.string() }),
  chainId: z.number().int(),
  multivault: address,
  curveId: wei256,
  snapshot: z.object({
    block: wei256,
    /** the block's timestamp, unix seconds */
    timestamp: z.number().int(),
    time: z.string(),
    /** the quest's last instant, rounded up to a whole second, unix seconds */
    questEnd: z.number().int(),
    /** true when the block is "now", read before the quest ended */
    provisional: z.boolean(),
  }),
  members: z.array(
    z.object({
      address,
      votingAccount: address,
      positions: z.array(positionSchema),
    }),
  ),
  memberVoters: z.number().int(),
  standings: z.array(standingSchema),
  top3: z.array(
    z.object({
      rank: z.number().int(),
      entryId: hex,
      tripleId: hex,
      label: z.string(),
      split: z.number(),
    }),
  ),
});
export type Resolution = z.infer<typeof resolutionSchema>;

export type SnapshotInput = {
  chainId: number;
  multivault: Address;
  curveId: bigint;
  quest: { id: Hex; label: string | null };
  snapshot: {
    block: bigint;
    timestamp: number;
    questEnd: number;
    provisional: boolean;
  };
  members: ReadonlyArray<{ address: Address; votingAccount: Address }>;
  /** the quest's "best of" triples, and the counter-triple holding each AGAINST side */
  entries: ReadonlyArray<{
    tripleId: Hex;
    counterId: Hex;
    entryId: Hex;
    label: string | null;
  }>;
  /** share price per term id, wei, at the snapshot block */
  prices: Readonly<Record<string, bigint>>;
  /** shares held per account and term at the snapshot block; accounts that are not members are ignored */
  shares: ReadonlyArray<{ account: Address; termId: Hex; shares: bigint }>;
  casts: readonly DelegatedCast[];
};

const sumOf = (xs: readonly bigint[]) => xs.reduce((s, x) => s + x, 0n);

/** The resolution of a quest from what the chain held at the snapshot block. */
export function buildResolution(input: SnapshotInput): Resolution {
  const { members, entries, prices, casts } = input;
  const priceOf = (termId: Hex) => ({
    vaults: [{ current_share_price: String(prices[termId] ?? 0n) }],
  });
  const held = (account: Address, termId: Hex) =>
    sumOf(
      input.shares
        .filter(
          (s) =>
            isAddressEqual(s.account, account) && sameHex(s.termId, termId),
        )
        .map((s) => s.shares),
    );
  const isMember = (account: Address) =>
    members.some((m) => isAddressEqual(m.address, account));
  const positionsOn = (termId: Hex) =>
    input.shares
      .filter(
        (s) =>
          sameHex(s.termId, termId) && s.shares > 0n && isMember(s.account),
      )
      .map((s) => ({
        account_id: getAddress(s.account),
        shares: String(s.shares),
      }));

  // the app's rows: the members' positions on each entry's triple and counter-triple
  const rows: StandingsTriple[] = entries.map((e) => ({
    term_id: e.tripleId,
    subject: { term_id: e.entryId, label: e.label },
    term: priceOf(e.tripleId),
    counter_term: priceOf(e.counterId),
    positions: positionsOn(e.tripleId),
    counter_positions: positionsOn(e.counterId),
  }));
  const { standings, totals } = scoreStandings(rows);
  const memberVoters = [...totals.values()].filter((v) => v > 0).length;

  const memberRows = members.map((m) => ({
    address: getAddress(m.address),
    votingAccount: getAddress(m.votingAccount),
    positions: entries.flatMap((e) =>
      (["FOR", "AGAINST"] as const).flatMap((side) => {
        const termId = side === "FOR" ? e.tripleId : e.counterId;
        const shares = held(m.address, termId);
        if (shares === 0n) return [];
        const mine = casts.filter(
          (c) =>
            isAddressEqual(c.member, m.address) && sameHex(c.termId, termId),
        );
        const cast = sumOf(mine.map((c) => c.shares));
        const delegatedShares = cast < shares ? cast : shares;
        return [
          {
            entryId: e.entryId,
            tripleId: e.tripleId,
            label: e.label ?? "Untitled entry",
            side,
            termId,
            shares: String(shares),
            amount: String(wei(String(shares), priceOf(termId))),
            delegated: mine.length
              ? {
                  shares: String(delegatedShares),
                  amount: String(wei(String(delegatedShares), priceOf(termId))),
                  casts: mine.map((c) => ({
                    delegate: getAddress(c.delegate),
                    txHash: c.txHash,
                    block: String(c.blockNumber),
                    shares: String(c.shares),
                    assets: String(c.assets),
                  })),
                }
              : null,
          },
        ];
      }),
    ),
  }));

  const standing = (s: Standing) => ({
    rank: s.rank,
    tripleId: s.tripleId,
    entryId: s.entryId,
    label: s.label,
    score: s.score,
    net: s.net,
    voters: s.voters,
    split: s.split,
    memberFor: String(s.memberFor),
    memberAgainst: String(s.memberAgainst),
    membersFor: s.membersFor,
    membersAgainst: s.membersAgainst,
  });

  return {
    version: 1,
    quest: { id: input.quest.id, label: input.quest.label ?? "Untitled quest" },
    chainId: input.chainId,
    multivault: getAddress(input.multivault),
    curveId: String(input.curveId),
    snapshot: {
      block: String(input.snapshot.block),
      timestamp: input.snapshot.timestamp,
      time: new Date(input.snapshot.timestamp * 1000).toISOString(),
      questEnd: input.snapshot.questEnd,
      provisional: input.snapshot.provisional,
    },
    members: memberRows,
    memberVoters,
    standings: standings.map(standing),
    top3: standings
      .filter((s) => s.split > 0)
      .map((s) => ({
        rank: s.rank,
        entryId: s.entryId,
        tripleId: s.tripleId,
        label: s.label,
        split: s.split,
      })),
  };
}
