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

// ------------------------------------------------------------------ reading a quest's schedule

/** `proposed`: no admin has scheduled it yet. */
export type QuestStatus = 'proposed' | 'upcoming' | 'ongoing' | 'past'

/** The part of a quest's outgoing triple the schedule reads (GraphQL `as_subject_triples`). */
export type ScheduleTriple = {
  creator_id: string
  predicate: { label: string | null } | null
  object: { label: string | null; data: string | null } | null
  /** positions on the triple's FOR side, default curve, of the listed admins */
  positions?: Array<{ account_id: string; shares: string }> | null
}

export type ScheduleOptions = {
  /** quest admin addresses, any case */
  admins: string[]
  now: Date
  /** length of a quest with a start and no end */
  durationDays: number
  /** predicate labels of the schedule triples */
  startsOn: string
  endsOn: string
}

/** Indexer share counts are wei strings. */
const shareCount = z.string().regex(/^\d+$/).transform(BigInt)

const heldByAdmin = (t: ScheduleTriple, admins: Set<string>) =>
  (t.positions ?? []).some((p) => {
    const shares = shareCount.safeParse(p.shares)
    return admins.has(p.account_id.toLowerCase()) && shares.success && shares.data > 0n
  })

/**
 * Latest timestamp among this predicate's schedule triples that an admin holds
 * shares on: the rule QuestVoteEnforcer applies (ADR 0002). One admin keeps one
 * schedule by redeeming the old one (ADR 0011); "latest" only settles two admins
 * holding different ones.
 */
function heldTimestamp(meta: ScheduleTriple[], predicate: string, admins: Set<string>) {
  const times = meta
    .filter((t) => t.predicate?.label === predicate && heldByAdmin(t, admins))
    .map((t) => parseTimestampAtomText(t.object?.data))
    .filter((s): s is number => s !== null)
  return times.length ? Math.max(...times) : null
}

/** "2026-11-30" → that day at local midnight (not UTC); other formats as Date parses them. */
function parseLocalDay(label?: string | null) {
  if (!label) return null
  const m = label.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(label)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * Object label of the first admin-created triple with this predicate, among the
 * pinned IPFS dates of quests scheduled before ADR 0002 (timestamp atoms excluded).
 */
function ipfsDateLabel(meta: ScheduleTriple[], predicate: string, admins: Set<string>) {
  return meta.find(
    (t) =>
      admins.has(t.creator_id.toLowerCase()) &&
      t.predicate?.label === predicate &&
      parseTimestampAtomText(t.object?.data) === null,
  )?.object?.label
}

const statusAt = (now: Date, start: Date, end: Date): QuestStatus =>
  now < start ? 'upcoming' : now <= end ? 'ongoing' : 'past'

/**
 * A quest's start, end (its last instant, inclusive) and status, from either format:
 * - timestamp atoms an admin holds shares on (ADR 0002): UTC instants, the end
 *   second read as its last millisecond (ADR 0010);
 * - otherwise the pinned `{ name: "YYYY-MM-DD" }` dates of admin-created triples,
 *   whole days in the visitor's timezone: a quest from the 30th to the 6th starts
 *   at local midnight on the 30th and closes at the end of the 6th.
 */
export function resolveQuestSchedule(
  triples: ScheduleTriple[] | null | undefined,
  { admins, now, durationDays, startsOn, endsOn }: ScheduleOptions,
): { status: QuestStatus; start: Date | undefined; end: Date | undefined } {
  const meta = triples ?? []
  const adminSet = new Set(admins.map((a) => a.toLowerCase()))

  const startSec = heldTimestamp(meta, startsOn, adminSet)
  if (startSec !== null) {
    const endSec = heldTimestamp(meta, endsOn, adminSet) ?? startSec + durationDays * 86_400 - 1
    const start = new Date(startSec * 1000)
    const end = new Date(endSec * 1000 + 999)
    return { status: statusAt(now, start, end), start, end }
  }

  const start = parseLocalDay(ipfsDateLabel(meta, startsOn, adminSet))
  if (!start) return { status: 'proposed', start: undefined, end: undefined }
  const lastDay =
    parseLocalDay(ipfsDateLabel(meta, endsOn, adminSet)) ??
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + durationDays - 1)
  const end = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1, 0, 0, 0, -1)
  return { status: statusAt(now, start, end), start, end }
}
