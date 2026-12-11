import { Link } from "react-router";

import { wholePercents } from "@intuition-box/core/quests/score-standings";

import { useQuestOutcome } from "./use-quest-outcome";

const DAY = 24 * 60 * 60 * 1000;
const BARS = ["bg-ib-brand", "bg-ib-brand/60", "bg-ib-brand/30"];
const PLACES = ["1st", "2nd", "3rd"];
const eyebrow =
  "font-sans text-[11px] font-medium uppercase tracking-[0.14em] text-white/45";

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
  const outcome = useQuestOutcome({ questId, end });
  const winners = outcome.standings.filter((s) => s.split > 0);
  const percents = wholePercents(winners.map((w) => w.split));
  const zone = timeZone === "UTC" ? " (UTC)" : "";

  return (
    <section
      aria-labelledby="recap-title"
      className="relative isolate overflow-hidden rounded-2xl border border-ib-brand/25 bg-ib-card p-4 text-white shadow sm:p-6"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-24 -z-10 h-72 w-72 rounded-full bg-ib-brand/10 blur-3xl"
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 id="recap-title" className={eyebrow}>
              Results
            </h2>
            <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-xs font-medium text-white/60">
              Voting closed
            </span>
          </div>
          <p className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            Closed {ago(end, new Date(), timeZone)}
          </p>
          <p className="mt-1 text-sm text-white/60">
            Voting ran from{" "}
            {start && (
              <>
                <span className="font-mono text-white/85 tabular-nums">
                  {formatDate(start, timeZone)}
                </span>{" "}
                to{" "}
              </>
            )}
            <span className="font-mono text-white/85 tabular-nums">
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
              <span className="text-base font-normal text-white/60">
                {reward.unit}
              </span>
            </div>
          </div>
        )}
      </div>

      {outcome.isLoading ? (
        <p className="mt-6 text-sm text-white/50" role="status">
          Reading the votes at the close…
        </p>
      ) : outcome.error ? (
        <p className="mt-6 text-sm text-ib-red">
          The votes couldn’t be counted. Refresh the page to try again.
        </p>
      ) : winners.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/55">
          No member voted on this quest: there is no winner.
        </p>
      ) : (
        <>
          <div
            className="mt-6 flex h-3 overflow-hidden rounded-full bg-white/10"
            aria-hidden
          >
            {winners.map((w, i) => (
              <div
                key={w.tripleId}
                className={`${BARS[i]} border-r-2 border-ib-card last:border-r-0`}
                style={{ width: `${w.split * 100}%` }}
              />
            ))}
          </div>
          <ol className="mt-4 grid gap-3 sm:grid-cols-3">
            {winners.map((w, i) => (
              <li
                key={w.tripleId}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-white/70">
                    <span className={`h-2.5 w-2.5 rounded-full ${BARS[i]}`} />
                    {PLACES[i]}
                  </span>
                  <span className="font-mono text-sm text-white/60 tabular-nums">
                    {percents[i]}%
                  </span>
                </div>
                <p className="mt-2 font-medium break-words text-white/90">
                  {w.label}
                </p>
                {reward && (
                  <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
                    {fmt(reward.amount * w.split)}{" "}
                    <span className="text-sm font-normal text-white/55">
                      {reward.unit}
                    </span>
                  </p>
                )}
                <p
                  className="mt-1 font-mono text-xs text-white/45 tabular-nums"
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
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm text-white/55">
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
            className="shrink-0 text-ib-brand hover:text-ib-brand/80"
          >
            Full ranking →
          </Link>
        </div>
      )}
    </section>
  );
}
