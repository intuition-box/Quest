/**
 * How each entry's share of the members' vote moved during a quest, replayed
 * from the quest's activity (lib/hooks/useActivityFeed.ts). Pure, no React.
 *
 * The share is the one the Vote page shows per entry: each member's stake on
 * the quest counts as 1, an entry gets each member's FOR share minus its
 * AGAINST share, and the sum is divided by the number of members who voted.
 *
 * It is an estimate: stakes are replayed from the amounts of the deposits and
 * withdrawals, not read from the vault at each instant, so fees and share-price
 * moves can shift a figure slightly from the count at the close.
 */

export type TimelineEvent = {
  kind: "submitted" | "voted" | "withdrew" | "flipped";
  side?: "for" | "against";
  fromSide?: "for" | "against";
  withdrawnAmount?: bigint;
  at: Date;
  account: { id: string };
  submission: { id: string; label: string };
  amount: bigint;
};

export type ShareTimeline = {
  /** the quest's entries, in the order they were submitted; `since` is when each one first appears (never before the start) */
  entries: Array<{ id: string; label: string; since: Date }>;
  /** one point each time the shares changed, oldest first, from the start to the end */
  points: Array<{ at: Date; shares: Record<string, number>; voters: number }>;
};

type Stake = { for: bigint; against: bigint };

/** A withdrawal of nearly the whole tracked stake empties it: the amounts differ by fees. */
const withdraw = (held: bigint, amount: bigint) =>
  amount * 10n >= held * 9n ? 0n : held - amount;

export function shareTimeline(
  events: readonly TimelineEvent[],
  {
    members,
    start,
    end,
  }: { members: readonly string[]; start: Date; end: Date },
): ShareTimeline {
  const isMember = new Set(members.map((m) => m.toLowerCase()));
  const ordered = [...events]
    .filter((e) => e.at.getTime() <= end.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const entries: ShareTimeline["entries"] = [];
  const known = new Set<string>();
  // member → entry → its stake on each side
  const stakes = new Map<string, Map<string, Stake>>();
  const stakeOf = (who: string, entry: string) => {
    const mine = stakes.get(who) ?? stakes.set(who, new Map()).get(who)!;
    return (
      mine.get(entry) ?? mine.set(entry, { for: 0n, against: 0n }).get(entry)!
    );
  };

  const snapshot = () => {
    const shares: Record<string, number> = Object.fromEntries(
      entries.map((e) => [e.id, 0]),
    );
    let voters = 0;
    for (const mine of stakes.values()) {
      let total = 0n;
      for (const s of mine.values()) total += s.for + s.against;
      if (total === 0n) continue;
      voters++;
      for (const [entry, s] of mine)
        shares[entry] =
          (shares[entry] ?? 0) + Number(s.for - s.against) / Number(total);
    }
    if (voters > 0) for (const id of Object.keys(shares)) shares[id] /= voters;
    return { shares, voters };
  };

  const points: ShareTimeline["points"] = [{ at: start, ...snapshot() }];
  for (const e of ordered) {
    const fresh = !known.has(e.submission.id);
    const at = e.at.getTime() < start.getTime() ? start : e.at;
    if (fresh) {
      known.add(e.submission.id);
      entries.push({
        id: e.submission.id,
        label: e.submission.label,
        since: at,
      });
    }
    const who = e.account.id.toLowerCase();
    if (isMember.has(who)) {
      const stake = stakeOf(who, e.submission.id);
      const side = e.side ?? "for";
      if (e.kind === "submitted") stake.for += e.amount;
      else if (e.kind === "voted") stake[side] += e.amount;
      else if (e.kind === "withdrew")
        stake[side] = withdraw(stake[side], e.amount);
      else {
        // a flip empties the old side and stakes on the new one
        stake[e.fromSide ?? (side === "for" ? "against" : "for")] = 0n;
        stake[side] += e.amount;
      }
    } else if (!fresh) continue;
    // a point for every change of the shares, and for every new entry (its line starts there, whoever submitted it)
    const point = { at, ...snapshot() };
    // several events of one transaction (or before the start): keep the last state of that instant
    if (points[points.length - 1].at.getTime() === at.getTime())
      points[points.length - 1] = point;
    else points.push(point);
  }
  // entries submitted later hold no share before: 0 on the earlier points (the chart draws a line from `since` only)
  for (const p of points) for (const e of entries) p.shares[e.id] ??= 0;
  const last = points[points.length - 1];
  if (last.at.getTime() < end.getTime())
    points.push({ at: end, shares: { ...last.shares }, voters: last.voters });
  return { entries, points };
}
