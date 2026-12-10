import { getAddress, type Address, type Hex } from "viem";

/**
 * The owner's delegates as the profile page edits them (spec/plan/profile.md
 * "Decided" 1 and 3, ADR 0015): a total per quest, one share per delegate
 * summing to 100 %, each delegate's cap per quest = total × share. A signed
 * delegation cannot change, so saving a changed cap or domain revokes the old
 * delegation and signs a new one.
 */

/** Under this many casts at the current total per quest, the budget is low (spec/plan/voting-account.md "Decided" 4). */
export const LOW_BALANCE_CASTS = 3n;

/** Shares are percentages with two decimals: basis points underneath. */
const FULL = 10_000;
const bps = (percent: number) => Math.round(percent * 100);

/** How many casts the budget pays at `totalPerQuest`; null with no total (no delegate yet). */
export function castsCovered(
  balance: bigint,
  totalPerQuest: bigint,
): bigint | null {
  return totalPerQuest > 0n ? balance / totalPerQuest : null;
}

/** Whether the budget covers fewer than three casts; never without delegates. */
export function isLowBalance(balance: bigint, totalPerQuest: bigint): boolean {
  return totalPerQuest > 0n && balance < LOW_BALANCE_CASTS * totalPerQuest;
}

/** Each cap as a percentage of their sum, two decimals, the last one taking the rounding so they sum to 100. */
export function sharesOfCaps(caps: readonly bigint[]): number[] {
  const total = caps.reduce((sum, cap) => sum + cap, 0n);
  if (total === 0n) return caps.map(() => 0);
  const points = caps.map((cap) =>
    Number((cap * BigInt(FULL) + total / 2n) / total),
  );
  points[points.length - 1] =
    FULL - points.slice(0, -1).reduce((a, b) => a + b, 0);
  return points.map((p) => p / 100);
}

/** A delegate's cap per quest: `total × percent`, to the basis point, rounded down. */
export function capOf(total: bigint, percent: number): bigint {
  return (total * BigInt(bps(percent))) / BigInt(FULL);
}

/** `n` equal shares summing to 100, two decimals, the last one taking the rounding. */
export function equalShares(n: number): number[] {
  if (n <= 0) return [];
  const each = Math.floor(FULL / n);
  return Array.from(
    { length: n },
    (_, i) => (i === n - 1 ? FULL - each * (n - 1) : each) / 100,
  );
}

/** The shares scaled so they sum to 100, keeping their proportions; equal when they are all 0. */
export function fillShares(shares: readonly number[]): number[] {
  const points = shares.map((s) => BigInt(Math.max(bps(s), 0)));
  return points.some((p) => p > 0n)
    ? sharesOfCaps(points)
    : equalShares(shares.length);
}

/** `left` basis points given to `weights` in their proportions (equal parts when all are 0), the rounding to the largest. */
function spread(weights: readonly number[], left: number): number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  const points = weights.map((w) =>
    sum > 0 ? Math.floor((w * left) / sum) : Math.floor(left / weights.length),
  );
  points[points.indexOf(Math.max(...points))] +=
    left - points.reduce((a, b) => a + b, 0);
  return points;
}

/**
 * The shares fitted to 100 around the locked ones: the locked shares stay,
 * the others take what they leave, in their proportions. With `reserve`
 * basis points kept aside (a newcomer's part). With nothing unlocked, the
 * locks give way and every share is scaled.
 */
function fitAround(
  shares: readonly number[],
  locked: readonly boolean[],
  reserve = 0,
): number[] {
  const points = shares.map((s) => Math.max(bps(s), 0));
  const free = points.map((_, i) => i).filter((i) => !locked[i]);
  if (free.length === 0) return spread(points, FULL - reserve);
  const held = points.reduce((sum, p, i) => (locked[i] ? sum + p : sum), 0);
  const given = spread(
    free.map((i) => points[i]),
    Math.max(FULL - held - reserve, 0),
  );
  free.forEach((i, k) => (points[i] = given[k]));
  return points;
}

/**
 * The shares once a delegate joins: the newcomer takes an equal part
 * (100 / n), or what the locked shares leave if that is less, and the others
 * are diluted to what is left in their current proportions, so their order
 * stays. A locked share does not move. The newcomer's share comes last.
 */
export function diluteShares(
  shares: readonly number[],
  locked: readonly boolean[] = [],
): number[] {
  if (shares.length === 0) return [100];
  const held = shares.reduce(
    (sum, s, i) => (locked[i] ? sum + Math.max(bps(s), 0) : sum),
    0,
  );
  const anyFree = shares.some((_, i) => !locked[i]);
  const mine = Math.min(
    Math.floor(FULL / (shares.length + 1)),
    anyFree ? FULL - held : FULL,
  );
  return [...fitAround(shares, locked, mine), mine].map((p) => p / 100);
}

/** The shares left after a removal, scaled back to 100 around the locked ones. */
export function refillShares(
  shares: readonly number[],
  locked: readonly boolean[] = [],
): number[] {
  return fitAround(shares, locked).map((p) => p / 100);
}

/**
 * The shares after `id` is set to `value`: the whole total stays given, so
 * the unlocked others take what is left of 100 %, in their current
 * proportions (equal parts when they are all at 0). A locked share does not
 * move, so `value` is kept between 0 and what the locked ones leave. With no
 * unlocked other, nothing can move: a lone delegate keeps 100 %.
 */
export function rebalanceShares(
  shares: Readonly<Record<string, number>>,
  id: string,
  value: number,
  locked: readonly string[] = [],
): Record<string, number> {
  const others = Object.keys(shares).filter((key) => key !== id);
  if (others.length === 0) return { [id]: 100 };
  const free = others.filter((key) => !locked.includes(key));
  if (free.length === 0) return { ...shares };
  const held = others.reduce(
    (sum, key) =>
      locked.includes(key) ? sum + Math.max(bps(shares[key]), 0) : sum,
    0,
  );
  const room = Math.max(FULL - held, 0);
  const mine = Math.min(
    Math.max(bps(Number.isFinite(value) ? value : 0), 0),
    room,
  );
  const given = spread(
    free.map((key) => Math.max(bps(shares[key]), 0)),
    room - mine,
  );
  return {
    ...shares,
    ...Object.fromEntries(free.map((key, i) => [key, given[i] / 100])),
    [id]: mine / 100,
  };
}

/**
 * The rows after one moves to another position, as on the vote page: each
 * position keeps its share and the delegates trade places. Moving the third
 * to the top gives it the first share; the first and second move down one
 * slot with theirs. Everything else of a row follows its delegate.
 */
export function moveKeepingShares<T extends { percent: number }>(
  rows: readonly T[],
  from: number,
  to: number,
): T[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= rows.length ||
    to >= rows.length
  )
    return [...rows];
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return next.map((row, i) => ({ ...row, percent: rows[i].percent }));
}

/** The marks of the share slider, in percent. */
export const SHARE_MARKS = [0, 25, 50, 75, 100] as const;

/** `value`, or the mark it is within `within` points of: a dragged slider settles on round shares. */
export function snapShare(value: number, within = 2): number {
  const mark = SHARE_MARKS.find((m) => Math.abs(m - value) <= within);
  return mark ?? value;
}

/** A delegation the owner gave, live on chain (`listPublishedBy`, not revoked). */
export type CurrentDelegation = {
  hash: Hex;
  delegate: Address;
  domainId: Hex;
  cap: bigint;
};

/** One delegate as edited: its share, its domain, and the live delegation it started from, if any. */
export type DelegateRow = {
  delegate: Address;
  percent: number;
  domainId: Hex;
  current?: Hex;
};

export type DelegateToSign = { delegate: Address; domainId: Hex; cap: bigint };

export type DelegateChanges<T extends CurrentDelegation = CurrentDelegation> =
  | { kind: "ok"; revoke: T[]; sign: DelegateToSign[] }
  | { kind: "invalid"; reason: string };

/**
 * What saving the edited delegates does: revoke every live delegation removed
 * or changed (cap or domain), sign every new or changed one. A row is left
 * alone when its domain is its live delegation's and it gives that cap
 * exactly, or shows the share the page derived from the live caps, unedited.
 */
export function planDelegateChanges<T extends CurrentDelegation>({
  total,
  rows,
  current,
}: {
  total: bigint;
  rows: readonly DelegateRow[];
  current: readonly T[];
}): DelegateChanges<T> {
  if (rows.length > 0) {
    if (total <= 0n)
      return { kind: "invalid", reason: "Set a total per quest above 0." };
    const zero = rows.find((r) => bps(r.percent) <= 0);
    if (zero)
      return {
        kind: "invalid",
        reason: `Give ${zero.delegate} a share above 0 %, or remove it.`,
      };
    const sum = rows.reduce((s, r) => s + bps(r.percent), 0);
    if (sum !== FULL)
      return {
        kind: "invalid",
        reason: `The shares add up to ${sum / 100} %: make them 100 %.`,
      };
    const seen = new Set<string>();
    for (const r of rows) {
      const key = `${getAddress(r.delegate)}:${r.domainId.toLowerCase()}`;
      if (seen.has(key))
        return {
          kind: "invalid",
          reason: `${r.delegate} is listed twice for the same quests.`,
        };
      seen.add(key);
    }
  }

  const byHash = new Map(current.map((c) => [c.hash.toLowerCase(), c]));
  // what the page shows for the live delegations (`sharesOfCaps`), at the total they sum to
  const shown = new Map(
    sharesOfCaps(current.map((c) => c.cap)).map((share, i) => [
      current[i].hash.toLowerCase(),
      bps(share),
    ]),
  );
  const liveTotal = current.reduce((sum, c) => sum + c.cap, 0n);
  const kept = new Set<string>();
  const sign: DelegateToSign[] = [];
  for (const row of rows) {
    const live = row.current
      ? byHash.get(row.current.toLowerCase())
      : undefined;
    // the row gives the live cap exactly, or it is the share shown at the total shown: the
    // shown shares are rounded, so a tolerance would hide a small edit (PR #21 review, finding 9)
    const unchanged =
      live &&
      live.domainId.toLowerCase() === row.domainId.toLowerCase() &&
      (capOf(total, row.percent) === live.cap ||
        (total === liveTotal &&
          shown.get(live.hash.toLowerCase()) === bps(row.percent)));
    if (live && unchanged) {
      kept.add(live.hash.toLowerCase());
      continue;
    }
    const cap = capOf(total, row.percent);
    if (cap === 0n)
      return {
        kind: "invalid",
        reason: `The cap of ${row.delegate} rounds to 0: raise the total or its share.`,
      };
    sign.push({ delegate: row.delegate, domainId: row.domainId, cap });
  }
  const revoke = current.filter((c) => !kept.has(c.hash.toLowerCase()));
  return { kind: "ok", revoke, sign };
}
