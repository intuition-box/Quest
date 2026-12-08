import { getAddress, type Address, type Hex } from 'viem'

/**
 * The owner's delegates as the profile page edits them (spec/plan/profile.md
 * "Decided" 1 and 3, ADR 0015): a total per quest, one share per delegate
 * summing to 100 %, each delegate's cap per quest = total × share. A signed
 * delegation cannot change, so saving a changed cap or domain revokes the old
 * delegation and signs a new one.
 */

/** Under this many casts at the current total per quest, the budget is low (spec/plan/voting-account.md "Decided" 4). */
export const LOW_BALANCE_CASTS = 3n

/** Shares are percentages with two decimals: basis points underneath. */
const FULL = 10_000
const bps = (percent: number) => Math.round(percent * 100)

/** How many casts the budget pays at `totalPerQuest`; null with no total (no delegate yet). */
export function castsCovered(balance: bigint, totalPerQuest: bigint): bigint | null {
  return totalPerQuest > 0n ? balance / totalPerQuest : null
}

/** Whether the budget covers fewer than three casts; never without delegates. */
export function isLowBalance(balance: bigint, totalPerQuest: bigint): boolean {
  return totalPerQuest > 0n && balance < LOW_BALANCE_CASTS * totalPerQuest
}

/** Each cap as a percentage of their sum, two decimals, the last one taking the rounding so they sum to 100. */
export function sharesOfCaps(caps: readonly bigint[]): number[] {
  const total = caps.reduce((sum, cap) => sum + cap, 0n)
  if (total === 0n) return caps.map(() => 0)
  const points = caps.map((cap) => Number((cap * BigInt(FULL) + total / 2n) / total))
  points[points.length - 1] = FULL - points.slice(0, -1).reduce((a, b) => a + b, 0)
  return points.map((p) => p / 100)
}

/** A delegate's cap per quest: `total × percent`, to the basis point, rounded down. */
export function capOf(total: bigint, percent: number): bigint {
  return (total * BigInt(bps(percent))) / BigInt(FULL)
}

/** The value a slider may take: at least 0, at most what the other sliders leave of 100 %. */
export function clampShare(shares: Readonly<Record<string, number>>, id: string, value: number): number {
  const others = Object.entries(shares).reduce((sum, [key, v]) => (key === id ? sum : sum + v), 0)
  return Math.min(Math.max(value, 0), Math.max(100 - others, 0))
}

/** A delegation the owner gave, live on chain (`listPublishedBy`, not revoked). */
export type CurrentDelegation = { hash: Hex; delegate: Address; domainId: Hex; cap: bigint }

/** One delegate as edited: its share, its domain, and the live delegation it started from, if any. */
export type DelegateRow = { delegate: Address; percent: number; domainId: Hex; current?: Hex }

export type DelegateToSign = { delegate: Address; domainId: Hex; cap: bigint }

export type DelegateChanges<T extends CurrentDelegation = CurrentDelegation> =
  | { kind: 'ok'; revoke: T[]; sign: DelegateToSign[] }
  | { kind: 'invalid'; reason: string }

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
  total: bigint
  rows: readonly DelegateRow[]
  current: readonly T[]
}): DelegateChanges<T> {
  if (rows.length > 0) {
    if (total <= 0n) return { kind: 'invalid', reason: 'Set a total per quest above 0.' }
    const zero = rows.find((r) => bps(r.percent) <= 0)
    if (zero) return { kind: 'invalid', reason: `Give ${zero.delegate} a share above 0 %, or remove it.` }
    const sum = rows.reduce((s, r) => s + bps(r.percent), 0)
    if (sum !== FULL) return { kind: 'invalid', reason: `The shares add up to ${sum / 100} %: make them 100 %.` }
    const seen = new Set<string>()
    for (const r of rows) {
      const key = `${getAddress(r.delegate)}:${r.domainId.toLowerCase()}`
      if (seen.has(key)) return { kind: 'invalid', reason: `${r.delegate} is listed twice for the same quests.` }
      seen.add(key)
    }
  }

  const byHash = new Map(current.map((c) => [c.hash.toLowerCase(), c]))
  // what the page shows for the live delegations (`sharesOfCaps`), at the total they sum to
  const shown = new Map(sharesOfCaps(current.map((c) => c.cap)).map((share, i) => [current[i].hash.toLowerCase(), bps(share)]))
  const liveTotal = current.reduce((sum, c) => sum + c.cap, 0n)
  const kept = new Set<string>()
  const sign: DelegateToSign[] = []
  for (const row of rows) {
    const live = row.current ? byHash.get(row.current.toLowerCase()) : undefined
    // the row gives the live cap exactly, or it is the share shown at the total shown: the
    // shown shares are rounded, so a tolerance would hide a small edit (PR #21 review, finding 9)
    const unchanged =
      live &&
      live.domainId.toLowerCase() === row.domainId.toLowerCase() &&
      (capOf(total, row.percent) === live.cap || (total === liveTotal && shown.get(live.hash.toLowerCase()) === bps(row.percent)))
    if (live && unchanged) {
      kept.add(live.hash.toLowerCase())
      continue
    }
    const cap = capOf(total, row.percent)
    if (cap === 0n) return { kind: 'invalid', reason: `The cap of ${row.delegate} rounds to 0: raise the total or its share.` }
    sign.push({ delegate: row.delegate, domainId: row.domainId, cap })
  }
  const revoke = current.filter((c) => !kept.has(c.hash.toLowerCase()))
  return { kind: 'ok', revoke, sign }
}
