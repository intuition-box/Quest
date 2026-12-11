import { useMemo, useState } from "react";
import { Link } from "react-router";

import { participation } from "@intuition-box/core/quests/participation";
import {
  sessionAxis,
  type AxisView,
} from "@intuition-box/core/quests/session-axis";
import { shareTimeline } from "@intuition-box/core/quests/share-timeline";
import { NoValue } from "@intuition-box/ui/no-value";
import { Button } from "@waveso/ui/button";

import { useActivityFeed } from "@/activity/use-activity-feed";
import { useNow } from "@/lib/use-now";

import { ActivityStrip } from "./activity-strip";
import { ShareTimelineChart } from "./share-timeline-chart";
import { useQuestOutcome } from "./use-quest-outcome";

const eyebrow =
  "font-sans text-xs font-medium uppercase tracking-widest text-subtle";

/**
 * The kinds of activity, in a fixed order and color: the brand's purple,
 * mint and orange, and a neutral gray, at the 500 step of Wave UI's palettes,
 * which share one lightness and hold white text.
 */
const SERIES = [
  {
    key: "submitted",
    label: "Entries submitted",
    short: "Entries",
    one: "entry submitted",
    color: "var(--wave-indigo-500)",
  },
  {
    key: "voted",
    label: "Stakes placed",
    short: "Stakes",
    one: "stake placed",
    color: "var(--mint-500)",
  },
  {
    key: "flipped",
    label: "Stakes flipped",
    short: "Flips",
    one: "stake flipped",
    color: "var(--wave-orange-500)",
  },
  // a removal, not a fourth hue: neutral grey, told apart by its lane
  {
    key: "withdrew",
    label: "Stakes withdrawn",
    short: "Withdrawn",
    one: "stake withdrawn",
    color: "var(--wave-gray-500)",
  },
] as const;

/** Enough events to hold a whole quest's session. */
const EVENTS = 2000;

/**
 * The participation in a running or ended quest (Overview): how many entries, from how
 * many people, how many voters and members, and what happened on each day of
 * the session: entries coming in, stakes placed on them, stakes flipped.
 */
export function QuestParticipation({
  questId,
  start,
  end,
  timeZone,
}: {
  questId: string;
  start: Date;
  end: Date;
  timeZone?: string;
}) {
  const now = useNow(60_000);
  const feed = useActivityFeed({ questId, limit: EVENTS });
  const outcome = useQuestOutcome({ questId, end });
  const data = useMemo(
    () => participation(feed.events, { start, end, timeZone }),
    [feed.events, start, end, timeZone],
  );
  const timeline = useMemo(
    // a running quest is replayed up to now: its lines stop there, the axis still covers the whole session
    () =>
      shareTimeline(feed.events, {
        members: outcome.members,
        start,
        end: new Date(Math.min(now, end.getTime())),
      }),
    [feed.events, outcome.members, start, end, now],
  );
  // the time axis the share chart uses, from the same inputs: the two charts line up
  const points = timeline.points;
  // the timeframe the reader zoomed into by dragging on either chart: both follow it
  const [view, setView] = useState<AxisView | null>(null);
  const axis = sessionAxis({
    start,
    end,
    now: points[points.length - 1].at,
    firstActivity: points.length > 1 ? points[1].at : undefined,
    view,
  });
  const moment = (t: number) =>
    new Date(t).toLocaleString(undefined, {
      weekday: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    });
  const sessionEvents = useMemo(
    () =>
      feed.events.filter(
        (e) =>
          e.at.getTime() >= start.getTime() && e.at.getTime() <= end.getTime(),
      ),
    [feed.events, start, end],
  );
  const totals = data.days.map(
    (d) => d.submitted + d.voted + d.flipped + d.withdrew,
  );
  const fullDay = (d: Date) =>
    d.toLocaleDateString(undefined, {
      weekday: "long",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const empty = totals.every((t) => t === 0);

  const tiles = [
    { label: "Entries", value: String(data.applications) },
    { label: "Applicants", value: String(data.applicants) },
    { label: "Voters", value: String(data.voters) },
    {
      label: "Members who voted",
      value: outcome.isLoading ? (
        <NoValue label="Loading" />
      ) : (
        `${outcome.memberVoters} / ${outcome.memberCount}`
      ),
    },
  ];

  return (
    <section
      aria-labelledby="participation-title"
      className="rounded-lg border border-edge bg-surface p-4 text-contrast shadow sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="participation-title" className="text-xl font-bold">
          Participation
        </h2>
        <Link
          to="../activity"
          relative="path"
          className="text-sm text-primary hover:text-primary/80"
        >
          See the activity log →
        </Link>
      </div>

      {feed.loading ? (
        <p className="mt-6 text-sm text-muted" role="status">
          Reading the quest’s activity…
        </p>
      ) : feed.status === "error" && feed.events.length === 0 ? (
        <p className="mt-6 text-sm text-danger">
          The quest’s activity couldn’t be loaded. Refresh the page to try
          again.
        </p>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-3 @xl:grid-cols-4">
            {tiles.map((t) => (
              <div
                key={t.label}
                className="rounded-lg border border-edge bg-surface p-4"
              >
                <dt className={eyebrow}>{t.label}</dt>
                <dd className="mt-1 font-mono text-3xl font-semibold tabular-nums">
                  {t.value}
                </dd>
              </div>
            ))}
          </dl>

          {/* the zoom both charts share: what it shows, and the way back */}
          <p
            className="mt-6 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted"
            aria-live="polite"
          >
            {view ? (
              <>
                <span>
                  Zoomed on{" "}
                  <span className="text-contrast">{moment(view.from)}</span> to{" "}
                  <span className="text-contrast">{moment(view.to)}</span>
                  {timeZone === "UTC" ? " UTC" : ""}
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setView(null)}
                >
                  Whole session
                </Button>
              </>
            ) : (
              "Drag across either chart to zoom both into a timeframe."
            )}
          </p>

          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <h3 className={eyebrow}>
              Activity over the session{timeZone === "UTC" ? " (UTC)" : ""}
            </h3>
            <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
              {SERIES.map((s) => (
                <li key={s.key} className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: s.color }}
                    aria-hidden
                  />
                  {s.label}
                </li>
              ))}
            </ul>
          </div>

          {empty ? (
            <p className="mt-4 rounded-lg border border-dashed border-edge px-4 py-6 text-center text-sm text-muted">
              Nothing happened on this quest during its session.
            </p>
          ) : (
            <ActivityStrip
              events={sessionEvents}
              axis={axis}
              series={SERIES}
              timeZone={timeZone}
              onView={setView}
            />
          )}

          {/* the same figures as a table, for screen readers */}
          <table className="sr-only">
            <caption>Activity per day of the quest</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                {SERIES.map((s) => (
                  <th key={s.key} scope="col">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.days.map((d) => (
                <tr key={d.day.getTime()}>
                  <th scope="row">{fullDay(d.day)}</th>
                  {SERIES.map((s) => (
                    <td key={s.key}>{d[s.key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <p className="mt-4 text-xs text-subtle">
            One dot where something happened; several things close together make
            one numbered mark, stretched from the first to the last. A stake
            placed is one entry staked on, FOR or AGAINST: a vote spread over
            three entries counts three. A flip moves a stake to the other side
            of the same entry; moving from one entry to another shows as a
            withdrawal and a new stake. Only what happened during the session is
            counted.
          </p>

          <h3 className={`mt-8 ${eyebrow}`}>
            Each entry’s share of the members’ vote
            {timeZone === "UTC" ? " (UTC)" : ""}
          </h3>
          {outcome.isLoading ? (
            <p className="mt-4 text-sm text-muted" role="status">
              Reading the members…
            </p>
          ) : (
            <ShareTimelineChart
              timeline={timeline}
              start={start}
              end={end}
              timeZone={timeZone}
              view={view}
              onView={setView}
            />
          )}
        </>
      )}
    </section>
  );
}
