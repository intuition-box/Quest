/**
 * The History's blocks and chips (ADR 0024), the blocks also in the Activity
 * feeds (ADR 0025). A delegated cast, the delegated votes (ADR 0020) of one
 * transaction, reads as one block; every other event stays its own row. The
 * History's chips filter that one list by the wallet's role.
 */

export type HistoryAccount = {
  id: string;
  label: string;
  image: string | null;
};

/** The part of a feed event this module reads. */
export type HistoryEvent = {
  id: string;
  txHash: string;
  at: Date;
  /** a deposit a delegate cast from the owner's voting account; `account` is the owner (ADR 0020). False for the owner's own vote through its DM (ADR 0033) */
  delegated: boolean;
  account: HistoryAccount;
  amount: bigint;
  quest: { id: string; label: string };
};

/** One delegated cast: every delegated vote of one transaction. */
export type HistoryCast<E extends HistoryEvent> = {
  kind: "cast";
  id: string;
  txHash: string;
  at: Date;
  /** the wallet behind the DM that redeemed the transaction (the DM itself when no candidate owns it), or null when unread */
  delegate: string | null;
  /** each owner wallet once, in the order they first appear: one voice each */
  owners: HistoryAccount[];
  quests: Array<{ id: string; label: string }>;
  /** the sum of the votes' amounts, in wei */
  total: bigint;
  /** the detail, grouped by owner */
  votes: E[];
};

export type HistoryItem<E extends HistoryEvent> =
  | { kind: "event"; event: E }
  | HistoryCast<E>;

export type HistoryFilter = "all" | "mine" | "for-others" | "for-me";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Folds each transaction's delegated votes into one block, placed where its
 * newest vote was; `events` is newest first. The delegate is `castBy`'s,
 * keyed by lowercase hash (the wallet behind the redeeming DM,
 * `delegated-votes.ts` `castByOf`), else the wallet when the transaction is
 * one its DMs redeemed (ADR 0023), else unknown.
 */
export function groupHistory<E extends HistoryEvent>(
  events: readonly E[],
  {
    castBy,
    wallet,
    redeemedTxs,
  }: {
    castBy: Readonly<Record<string, string>>;
    wallet: string | null;
    redeemedTxs: readonly string[];
  },
): HistoryItem<E>[] {
  const redeemed = new Set(redeemedTxs.map((h) => h.toLowerCase()));
  const casts = new Map<string, HistoryCast<E>>();
  const items: HistoryItem<E>[] = [];

  for (const event of events) {
    if (!event.delegated) {
      items.push({ kind: "event", event });
      continue;
    }
    const tx = event.txHash.toLowerCase();
    let block = casts.get(tx);
    if (!block) {
      block = {
        kind: "cast",
        id: `cast:${tx}`,
        txHash: event.txHash,
        at: event.at,
        delegate: castBy[tx] ?? (wallet && redeemed.has(tx) ? wallet : null),
        owners: [],
        quests: [],
        total: 0n,
        votes: [],
      };
      casts.set(tx, block);
      items.push(block);
    }
    if (!block.owners.some((o) => same(o.id, event.account.id)))
      block.owners.push(event.account);
    if (!block.quests.some((q) => q.id === event.quest.id))
      block.quests.push(event.quest);
    block.total += event.amount;
    block.votes.push(event);
  }

  for (const block of casts.values()) {
    const rank = (e: E) =>
      block.owners.findIndex((o) => same(o.id, e.account.id));
    // Array.prototype.sort is stable: each owner's votes keep the feed's order
    block.votes.sort((a, b) => rank(a) - rank(b));
  }
  return items;
}

/**
 * The rows one chip keeps. My votes: the wallet's personal rows (votes,
 * withdrawals, flips, submissions). Cast for others: the blocks it sent as a
 * delegate. Cast for me: the blocks in which it is an owner. A block can
 * match both role chips.
 */
export function filterHistory<E extends HistoryEvent>(
  items: readonly HistoryItem<E>[],
  filter: HistoryFilter,
  wallet: string,
): HistoryItem<E>[] {
  switch (filter) {
    case "all":
      return [...items];
    case "mine":
      return items.filter((i) => i.kind === "event");
    case "for-others":
      return items.filter(
        (i) =>
          i.kind === "cast" && i.delegate !== null && same(i.delegate, wallet),
      );
    case "for-me":
      return items.filter(
        (i) => i.kind === "cast" && i.owners.some((o) => same(o.id, wallet)),
      );
  }
}
