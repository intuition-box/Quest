import type { Address, Hex, PublicClient } from "viem";

import { snapshotBlock } from "../quests/resolution";
import {
  membersOfClaims,
  readAdminBacking,
  readEntries,
  readSharesAndPrices,
  type ChainReader,
} from "../quests/resolution-reads";
import type { GraphqlRequest } from "../quests/schedule";
import type {
  SignalQuest,
  SignalQuestData,
  SignalTriple,
} from "./delegate-signal";

/**
 * The reads behind the signal on a delegate (ADR 0021): an ended quest as it
 * stood at its snapshot block, the block the resolution script reads (ADR
 * 0076): the last one at or before the quest's end second, searched below the
 * deployment block when needed (ADR 0068). The members then, the
 * entries then and every position then, through the batched client (ADR
 * 0019), reusing the script's own reads (`resolution-reads.ts`). An ended
 * quest's snapshot never changes, so the caller caches it for the session.
 */

/** The client methods the reads need: the batched delegation client has them all. */
export type SnapshotClient = Pick<PublicClient, "getBlock" | "getBlockNumber"> &
  Pick<ChainReader, "multicall">;

export type SnapshotDeps = {
  client: SnapshotClient;
  gql: GraphqlRequest;
  multivault: Address;
  /** The quest admins: they decide who is a member. */
  admins: readonly Address[];
  /** The default curve id. */
  curveId: bigint;
  /** The enforcer's deployment block: where the search starts; a quest ended before it is searched from block 0. */
  deployBlock: bigint;
};

type Share = { account: Address; termId: Hex; shares: bigint };

/** What does not depend on the delegates shown: the quest's block, entries, members and their positions. */
export type QuestSnapshot = {
  block: bigint;
  entries: Array<{
    tripleId: Hex;
    counterId: Hex;
    entryId: Hex;
    label: string | null;
  }>;
  members: Address[];
  memberShares: Share[];
  prices: Record<string, bigint>;
};

/** One multicall holds every call of a quest: the batched client sends it as one request. */
const ONE_MULTICALL = 100_000;

/**
 * The quest at its snapshot block: the block, the entries created by then,
 * the members (accounts of `claims` an admin backs at the block) and their
 * positions. Throws while the chain has not reached the quest's end.
 */
export async function readQuestSnapshot(
  deps: SnapshotDeps,
  quest: { id: string; endDate: string },
  claims: ReadonlyArray<{ termId: Hex; account: Address }>,
): Promise<QuestSnapshot> {
  const { client, gql, multivault, admins, curveId, deployBlock } = deps;
  const timestampOf = async (n: bigint) =>
    Number((await client.getBlock({ blockNumber: n })).timestamp);
  // the end is read as its last millisecond (ADR 0010): its second is the last one of the quest
  const endSecond = Math.floor(Date.parse(quest.endDate) / 1000);
  const block = await snapshotBlock(endSecond, {
    latest: await client.getBlockNumber(),
    timestampOf,
    from: deployBlock,
  });
  if (block === null)
    throw new Error(
      `The chain has not reached the end of quest ${quest.id} yet`,
    );

  // the quest id is a 32-byte term id from the indexer
  const questId = quest.id as Hex;
  const [snapshotTime, backed] = await Promise.all([
    timestampOf(block),
    readAdminBacking(client, {
      multivault,
      admins,
      claimIds: claims.map((c) => c.termId),
      curveId,
      block,
    }),
  ]);
  const entries = await readEntries(gql, {
    questId,
    before: new Date(snapshotTime * 1000).toISOString(),
  });
  const backedSet = new Set(backed);
  const members = membersOfClaims(
    claims.map((c) => ({
      subject: { data: c.account },
      positions: backedSet.has(c.termId) ? [{ account_id: c.account }] : [],
    })),
  );
  const termIds = entries.flatMap((e) => [e.tripleId, e.counterId]);
  const { shares, prices } = await readSharesAndPrices(client, {
    multivault,
    accounts: members,
    termIds,
    curveId,
    block,
    chunk: ONE_MULTICALL,
  });
  return { block, entries, members, memberShares: shares, prices };
}

/** The shares of `delegates` on the snapshot's entries at its block, in one multicall. */
export async function readDelegateShares(
  deps: SnapshotDeps,
  snapshot: QuestSnapshot,
  delegates: readonly Address[],
): Promise<Share[]> {
  const { client, multivault, curveId } = deps;
  const termIds = snapshot.entries.flatMap((e) => [e.tripleId, e.counterId]);
  const { shares } = await readSharesAndPrices(client, {
    multivault,
    accounts: delegates,
    termIds,
    curveId,
    block: snapshot.block,
    chunk: ONE_MULTICALL,
  });
  return shares;
}

const priceOf = (price: bigint | undefined) => ({
  vaults: [{ current_share_price: String(price ?? 0n) }],
});

/**
 * The quest's snapshot as the signal reads it: one triple per entry, its FOR
 * and AGAINST positions of the members and the delegates (an account read
 * twice is counted once), the members then.
 */
export function signalQuestData(
  quest: SignalQuest,
  snapshot: QuestSnapshot,
  delegateShares: readonly Share[],
): SignalQuestData {
  const held = new Map<string, Share>();
  for (const s of [...snapshot.memberShares, ...delegateShares]) {
    if (s.shares > 0n) held.set(`${s.account.toLowerCase()}:${s.termId}`, s);
  }
  const positionsOn = (termId: Hex) =>
    [...held.values()]
      .filter((s) => s.termId === termId)
      .map((s) => ({ account_id: s.account, shares: String(s.shares) }));
  const triples: SignalTriple[] = snapshot.entries.map((e) => ({
    term_id: e.tripleId,
    object_id: quest.id,
    subject: { term_id: e.entryId, label: e.label },
    term: priceOf(snapshot.prices[e.tripleId]),
    counter_term: priceOf(snapshot.prices[e.counterId]),
    positions: positionsOn(e.tripleId),
    counter_positions: positionsOn(e.counterId),
  }));
  return { quest, members: snapshot.members, triples };
}
