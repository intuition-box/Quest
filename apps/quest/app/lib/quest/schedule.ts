import { z } from 'zod'

/**
 * Quest dates as timestamp atoms (ADR 0002): the atom data is the unix time in
 * seconds as plain decimal text, which `QuestVoteEnforcer` parses on chain
 * (1 to 12 digits, nothing else). Shared by the app and the seed script, so no
 * React and no path aliases here.
 */

const MAX_TIMESTAMP = 999_999_999_999

/** What the enforcer reads as a timestamp: 1 to 12 decimal digits. */
const timestampText = z.string().regex(/^\d{1,12}$/)

/** Unix seconds as the text of a timestamp atom: canonical, no leading zeros. */
export function timestampAtomText(seconds: number): string {
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > MAX_TIMESTAMP) {
    throw new RangeError(`Not a timestamp the enforcer can read: ${seconds}`)
  }
  return String(seconds)
}

/** Unix seconds from a timestamp atom's data, or null when it is not one. */
export function parseTimestampAtomText(data: unknown): number | null {
  const parsed = timestampText.safeParse(data)
  return parsed.success ? Number(parsed.data) : null
}

/** "YYYY-MM-DD" → that day's 00:00:00 UTC, in unix seconds (ADR 0010). */
export function utcDayStart(day: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  const ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : Number.NaN
  // Date.UTC rolls 2026-02-30 over to March: refuse days that do not exist
  if (!m || new Date(ms).toISOString().slice(0, 10) !== day) {
    throw new RangeError(`Not a calendar day (YYYY-MM-DD): "${day}"`)
  }
  return ms / 1000
}

/** "YYYY-MM-DD" → that day's 23:59:59 UTC, its last whole second (ADR 0010). */
export const utcDayEnd = (day: string): number => utcDayStart(day) + 86_399
