/**
 * The participation in a quest, from its activity (lib/hooks/useActivityFeed.ts):
 * how many entries came in and from how many people, how many people voted,
 * and what happened on each day of the session. Pure, no React.
 */

const DAY = 24 * 60 * 60 * 1000;

export type ParticipationEvent = {
  kind: "submitted" | "voted" | "withdrew" | "flipped";
  at: Date;
  account: { id: string };
};

export type ParticipationDay = {
  /** midnight UTC of the calendar day, in the quest's timezone */
  day: Date;
  /** entries submitted that day */
  submitted: number;
  /** stakes placed on entries that day (a vote over three entries is three) */
  voted: number;
  /** stakes moved from one side of an entry to the other that day */
  flipped: number;
  /** stakes taken off an entry that day, without moving to its other side */
  withdrew: number;
};

export type Participation = {
  applications: number;
  /** distinct accounts that submitted an entry */
  applicants: number;
  /** distinct accounts that staked on an entry (a delegated stake counts for its owner) */
  voters: number;
  days: ParticipationDay[];
};

/** The calendar day of an instant in a timezone (the runtime's by default), as a day number. */
const dayNumber = (d: Date, timeZone?: string) => {
  const [y, m, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(d)
    .split("-")
    .map(Number);
  return Date.UTC(y, m - 1, day) / DAY;
};

/**
 * Counts over the session `[start, end]`: events outside it are left out (stakes
 * can still move after the end, and they do not count). One bucket per calendar
 * day from the start's day to the end's, in `timeZone`.
 */
export function participation(
  events: readonly ParticipationEvent[],
  { start, end, timeZone }: { start: Date; end: Date; timeZone?: string },
): Participation {
  const first = dayNumber(start, timeZone);
  const last = Math.max(first, dayNumber(end, timeZone));
  const days: ParticipationDay[] = Array.from(
    { length: last - first + 1 },
    (_, i) => ({
      day: new Date((first + i) * DAY),
      submitted: 0,
      voted: 0,
      flipped: 0,
      withdrew: 0,
    }),
  );
  const applicants = new Set<string>();
  const voters = new Set<string>();
  let applications = 0;
  for (const e of events) {
    const t = e.at.getTime();
    if (t < start.getTime() || t > end.getTime()) continue;
    const bucket = days[dayNumber(e.at, timeZone) - first];
    if (!bucket) continue;
    const who = e.account.id.toLowerCase();
    if (e.kind === "submitted") {
      applications++;
      applicants.add(who);
      bucket.submitted++;
    } else if (e.kind === "voted") {
      voters.add(who);
      bucket.voted++;
    } else if (e.kind === "flipped") {
      voters.add(who);
      bucket.flipped++;
    } else if (e.kind === "withdrew") bucket.withdrew++;
  }
  return {
    applications,
    applicants: applicants.size,
    voters: voters.size,
    days,
  };
}
