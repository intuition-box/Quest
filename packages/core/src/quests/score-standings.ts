/**
 * The pure part of the live winner split (see `standings.ts` for the rules):
 * the score of a quest's entries from its triples and the members' positions
 * on them. Shared by the standings hook and the delegate signal
 * (lib/delegation/delegate-signal.ts), with no React.
 */

const WINNERS = 3;

export type Price = { vaults: Array<{ current_share_price: string }> } | null;
export type Pos = Array<{ account_id: string; shares: string }>;
export type StandingsTriple = {
  term_id: string;
  subject: { term_id: string; label: string | null } | null;
  term: Price;
  counter_term: Price;
  positions: Pos;
  counter_positions: Pos;
};

export type Standing = {
  /** the entry's "best of" triple */
  tripleId: string;
  entryId: string;
  label: string;
  /** sum of member vote shares (one member = 1) */
  score: number;
  /** same, before flooring at 0 (AGAINST can outweigh FOR) */
  net: number;
  /** members who staked on this entry, either side */
  voters: number;
  /** share of the reward, 0 to 1 (top 3 only) */
  split: number;
  rank: number;
  /** members' stakes on this entry, in wei, and how many members per side */
  memberFor: bigint;
  memberAgainst: bigint;
  membersFor: number;
  membersAgainst: number;
};

/** Value of a position (shares × share price), in wei. */
export const wei = (shares: string, price: Price) => {
  const p = price?.vaults[0]?.current_share_price;
  return p ? (BigInt(shares) * BigInt(p)) / 10n ** 18n : 0n;
};
/** Same, in TRUST as a float. */
const value = (shares: string, price: Price) =>
  Number(wei(shares, price)) / 1e18;

/** Whole percentages that sum to 100 (largest remainder). */
export const wholePercents = (parts: number[]) => {
  const total = parts.reduce((a, b) => a + b, 0);
  if (total <= 0) return parts.map(() => 0);
  const exact = parts.map((p) => (p / total) * 100);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  for (const i of exact
    .map((e, i) => [e - floors[i], i] as const)
    .sort((a, b) => b[0] - a[0])
    .map(([, i]) => i)) {
    if (left-- <= 0) break;
    floors[i]++;
  }
  return floors;
};

/**
 * How each member split its vote: per entry (keyed by the entry's triple id),
 * each member's signed share of its own stake on the quest, FOR minus AGAINST
 * (−1…1). A member's shares sum to 1 in absolute value, and an entry's shares
 * sum to its `net` in `scoreStandings`. `voters` are the members with a stake,
 * in the order they first appear.
 */
export function memberVotes(triples: readonly StandingsTriple[]): {
  byEntry: Map<string, Map<string, number>>;
  voters: string[];
} {
  const totals = new Map<string, number>();
  const add = (a: string, v: number) => totals.set(a, (totals.get(a) ?? 0) + v);
  for (const t of triples) {
    t.positions.forEach((p) => add(p.account_id, value(p.shares, t.term)));
    t.counter_positions.forEach((p) =>
      add(p.account_id, value(p.shares, t.counter_term)),
    );
  }
  const byEntry = new Map<string, Map<string, number>>();
  for (const t of triples) {
    const row = new Map<string, number>();
    const put = (a: string, v: number) => {
      const total = totals.get(a);
      if (total) row.set(a, (row.get(a) ?? 0) + v / total);
    };
    t.positions.forEach((p) => put(p.account_id, value(p.shares, t.term)));
    t.counter_positions.forEach((p) =>
      put(p.account_id, -value(p.shares, t.counter_term)),
    );
    byEntry.set(t.term_id, row);
  }
  return {
    byEntry,
    voters: [...totals].filter(([, v]) => v > 0).map(([a]) => a),
  };
}

/**
 * The winner split of a quest from the triples of its entries, whose positions
 * are the members' only (see the rules above): each member's stakes are
 * normalised to 1, an entry scores its FOR shares minus its AGAINST shares,
 * floored at 0, and the top 3 share the reward. `totals` is each member's
 * stake on the quest.
 */
export function scoreStandings(triples: StandingsTriple[]): {
  standings: Standing[];
  totals: Map<string, number>;
} {
  // each member's total stake on this quest (FOR + AGAINST): their 100%
  const totals = new Map<string, number>();
  const add = (a: string, v: number) => totals.set(a, (totals.get(a) ?? 0) + v);
  for (const t of triples) {
    t.positions.forEach((p) => add(p.account_id, value(p.shares, t.term)));
    t.counter_positions.forEach((p) =>
      add(p.account_id, value(p.shares, t.counter_term)),
    );
  }
  const share = (a: string, v: number) =>
    totals.get(a) ? v / totals.get(a)! : 0;

  const scored = triples
    .map((t) => {
      const pro = t.positions.reduce(
        (s, p) => s + share(p.account_id, value(p.shares, t.term)),
        0,
      );
      const con = t.counter_positions.reduce(
        (s, p) => s + share(p.account_id, value(p.shares, t.counter_term)),
        0,
      );
      return {
        tripleId: t.term_id,
        entryId: t.subject?.term_id ?? "",
        label: t.subject?.label ?? "Untitled entry",
        score: Math.max(0, pro - con),
        net: pro - con,
        voters: new Set(
          [...t.positions, ...t.counter_positions].map((p) => p.account_id),
        ).size,
        memberFor: t.positions.reduce((s, p) => s + wei(p.shares, t.term), 0n),
        memberAgainst: t.counter_positions.reduce(
          (s, p) => s + wei(p.shares, t.counter_term),
          0n,
        ),
        membersFor: t.positions.length,
        membersAgainst: t.counter_positions.length,
      };
    })
    .sort((a, b) => b.score - a.score);

  const winners = scored.filter((s) => s.score > 0).slice(0, WINNERS);
  const winnersScore = winners.reduce((s, w) => s + w.score, 0);
  const standings: Standing[] = scored.map((s, i) => ({
    ...s,
    rank: i + 1,
    split: i < winners.length && winnersScore > 0 ? s.score / winnersScore : 0,
  }));

  return { standings, totals };
}
