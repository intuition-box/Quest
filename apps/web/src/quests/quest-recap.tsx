import { Link } from "react-router";

import { wholePercents } from "@intuition-box/core/quests/score-standings";
import { Badge } from "@waveso/ui/badge";

import { useNow } from "@/lib/use-now";

import { useQuestOutcome } from "./use-quest-outcome";

const DAY = 24 * 60 * 60 * 1000;
const BARS = ["bg-primary", "bg-primary/60", "bg-primary/30"];
const PLACES = ["1st", "2nd", "3rd"];
const eyebrow =
  "font-sans text-xs font-medium uppercase tracking-widest text-subtle";

const fmt = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });

const formatDate = (d: Date, timeZone?: string) =>
  d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  });

/** The calendar day of an instant in a timezone (the visitor's by default), as a day number. */
const dayOf = (d: Date, timeZone?: string) => {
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

/** "today", "yesterday", "3 days ago", "2 weeks ago": counted in calendar days, as the dates beside it read. */
const ago = (from: Date, now: Date, timeZone?: string) => {
  const days = Math.max(0, dayOf(now, timeZone) - dayOf(from, timeZone));
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (days >= 60) return rtf.format(-Math.round(days / 30), "month");
  if (days >= 14) return rtf.format(-Math.round(days / 7), "week");
  return rtf.format(-days, "day");
};

/**
 * The recap of an ended quest: when the vote ran, how long ago it closed, the
 * three winners and how they share the reward. The standings are the members'
 * votes at the quest's snapshot block (lib/hooks/useQuestOutcome.ts).
 */
export function QuestRecap({
  questId,
  start,
  end,
  timeZone,
  reward,
}: {
  questId: string;
  start: Date | null;
  end: Date;
  timeZone?: string;
  reward: { amount: number; unit: string } | null;
}) {
  const now = useNow(60_000);
  const outcome = useQuestOutcome({ questId, end });
  const winners = outcome.standings.filter((s) => s.split > 0);
  const percents = wholePercents(winners.map((w) => w.split));
  const zone = timeZone === "UTC" ? " (UTC)" : "";

  return (
    <section
      aria-labelledby="recap-title"
      className="relative isolate overflow-hidden rounded-lg border border-primary/25 bg-surface p-4 text-contrast shadow sm:p-6"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-24 -z-10 h-72 w-72 rounded-full bg-primary/10 blur-3xl"
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 id="recap-title" className={eyebrow}>
              Results
            </h2>
            <Badge variant="secondary">Voting closed</Badge>
          </div>
          <p className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            Closed {ago(end, new Date(now), timeZone)}
          </p>
          <p className="mt-1 text-sm text-muted">
            Voting ran from{" "}
            {start && (
              <>
                <span className="font-mono text-contrast tabular-nums">
                  {formatDate(start, timeZone)}
                </span>{" "}
                to{" "}
              </>
            )}
            <span className="font-mono text-contrast tabular-nums">
              {formatDate(end, timeZone)}
            </span>
            {zone}.
          </p>
        </div>
        {reward && (
          <div className="text-right">
            <div className={eyebrow}>Reward</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {fmt(reward.amount)}{" "}
              <span className="text-base font-normal text-muted">
                {reward.unit}
              </span>
            </div>
          </div>
        )}
      </div>

      {outcome.isLoading ? (
        <p className="mt-6 text-sm text-muted" role="status">
          Reading the votes at the close…
        </p>
      ) : outcome.error ? (
        <p className="mt-6 text-sm text-danger">
          The votes couldn’t be counted. Refresh the page to try again.
        </p>
      ) : winners.length === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed border-edge px-4 py-6 text-center text-sm text-muted">
          No member voted on this quest: there is no winner.
        </p>
      ) : (
        <>
          <div
            className="mt-6 flex h-3 overflow-hidden rounded-full bg-secondary"
            aria-hidden
          >
            {winners.map((w, i) => (
              <div
                key={w.tripleId}
                className={`${BARS[i]} border-r-2 border-surface last:border-r-0`}
                style={{ width: `${w.split * 100}%` }}
              />
            ))}
          </div>
          <ol className="mt-4 grid gap-3 @xl:grid-cols-3">
            {winners.map((w, i) => (
              <li
                key={w.tripleId}
                className="rounded-lg border border-edge bg-surface p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-muted">
                    <span className={`h-2.5 w-2.5 rounded-full ${BARS[i]}`} />
                    {PLACES[i]}
                  </span>
                  <span className="font-mono text-sm text-muted tabular-nums">
                    {percents[i]}%
                  </span>
                </div>
                <p className="mt-2 font-medium break-words text-contrast">
                  {w.label}
                </p>
                {reward && (
                  <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
                    {fmt(reward.amount * w.split)}{" "}
                    <span className="text-sm font-normal text-muted">
                      {reward.unit}
                    </span>
                  </p>
                )}
                <p
                  className="mt-1 font-mono text-xs text-subtle tabular-nums"
                  title="Member votes (one member = 1)"
                >
                  {fmt(w.score)} member vote{w.score === 1 ? "" : "s"}
                </p>
              </li>
            ))}
          </ol>
        </>
      )}

      {!outcome.isLoading && !outcome.error && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
          <p>
            {outcome.memberVoters} of {outcome.memberCount} members voted.{" "}
            {outcome.source === "snapshot" ? (
              <>
                Counted at block{" "}
                <span className="font-mono tabular-nums">
                  {String(outcome.block)}
                </span>
                , the first after the close: later changes don’t count.
              </>
            ) : (
              <>
                Counted from current positions, which can still move: the vote
                at the close couldn’t be read here.
              </>
            )}
          </p>
          <Link
            to="../vote"
            relative="path"
            className="shrink-0 text-primary hover:text-primary/80"
          >
            Full ranking →
          </Link>
        </div>
      )}
    </section>
  );
}
