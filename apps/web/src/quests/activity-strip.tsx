import { useRef, useState } from "react";

import {
  DAY,
  type AxisView,
  type SessionAxis,
} from "@intuition-box/core/quests/session-axis";

import { useTimeBrush } from "./use-time-brush";

/** The plot's side margins: those of the share chart below it (ShareTimelineChart), so the two time axes line up. */
const SIDE = { left: 40, right: 14 };
const LANE = 40;
/** Events closer than this part of the width are drawn as one dot, with their count. */
const MERGE = 0.016;

export type ActivitySeries = ReadonlyArray<{
  key: "submitted" | "voted" | "flipped" | "withdrew";
  label: string;
  short: string;
  color: string;
}>;
type Counted = { kind: string; at: Date };
type Cluster = { from: number; to: number; at: number; n: number };

/** A dot's radius: one event is small, a burst grows with the square root of its count (the area tells the count). */
const radius = (n: number) => Math.min(LANE / 2 - 2, 3 + 2.6 * Math.sqrt(n));
/** The plot's width the dots are kept apart for: a narrower screen lets neighbours touch, never hides one. */
const TYPICAL_WIDTH = 880;

/** The events of one kind, oldest first, grouped when they would overlap on the axis. */
function clusters(times: number[], frac: (t: number) => number): Cluster[] {
  let out: Cluster[] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && frac(t) - frac(last.from) < MERGE) {
      last.to = t;
      last.n++;
      last.at = (last.from + last.to) / 2;
    } else out.push({ from: t, to: t, at: t, n: 1 });
  }
  // two bursts whose dots would overlap become one, until none does
  for (let merged = true; merged;) {
    merged = false;
    const next: Cluster[] = [];
    for (const c of out) {
      const last = next[next.length - 1];
      if (
        last &&
        (frac(c.from) - frac(last.to)) * TYPICAL_WIDTH <
          Math.max(radius(last.n), 9) + Math.max(radius(c.n), 9) + 2
      ) {
        last.to = c.to;
        last.n += c.n;
        last.at = (last.from + last.to) / 2;
        merged = true;
      } else next.push({ ...c });
    }
    out = next;
  }
  return out;
}

/**
 * The quest's activity as dots on the session's shared time axis
 * (lib/quest/session-axis.ts): one lane per kind of event, one dot where
 * something happened, larger and numbered when several things happened
 * together. The days to come are squeezed after "now", as on the share chart.
 */
export function ActivityStrip({
  events,
  axis,
  series,
  timeZone,
  onView,
}: {
  events: readonly Counted[];
  /** the session's axis, zoomed when the reader selected a timeframe */
  axis: SessionAxis;
  series: ActivitySeries;
  timeZone?: string;
  /** a timeframe was selected by dragging on the plot (null: back to the whole session) */
  onView?: (view: AxisView | null) => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const brush = useTimeBrush({
    axis,
    plot: () => {
      const r = plot.current?.getBoundingClientRect();
      return r ? { left: r.left, width: r.width } : null;
    },
    onSelect: onView,
  });
  const [active, setActive] = useState<string | null>(null);
  const { t0, tNow, tDetail, stepMs, steps, squeezed, hourStep } = axis;
  const height = LANE * series.length;
  const pct = (t: number) => `${axis.frac(t) * 100}%`;
  const span = (from: number, to: number) => ({
    left: pct(from),
    width: `${(axis.frac(to) - axis.frac(from)) * 100}%`,
  });
  const lanes = series.map((s) => ({
    ...s,
    dots: clusters(
      events
        .filter(
          (e) =>
            e.kind === s.key &&
            e.at.getTime() >= t0 &&
            e.at.getTime() <= tDetail,
        )
        .map((e) => e.at.getTime()),
      axis.frac,
    ),
  }));

  const dayLabel = (t: number) =>
    new Date(t).toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      timeZone,
    });
  const hourLabel = (t: number) =>
    new Date(t).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    });
  const startsDay = (t: number) => (t - axis.origin) % DAY === 0;
  const moment = (t: number) =>
    `${new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone })}, ${hourLabel(t)}`;
  const when = (c: Cluster) =>
    (hourLabel(c.from) === hourLabel(c.to) && c.to - c.from < DAY
      ? moment(c.from)
      : `${moment(c.from)} to ${c.to - c.from < DAY ? hourLabel(c.to) : moment(c.to)}`) +
    (timeZone === "UTC" ? " UTC" : "");
  // the gridlines of the share chart: where a step of the detailed part begins
  const grid = hourStep
    ? [
        ...steps,
        ...(steps.length && steps[steps.length - 1] + stepMs <= tDetail
          ? [steps[steps.length - 1] + stepMs]
          : []),
      ]
    : steps;

  return (
    <div
      className="mt-8"
      style={{ paddingLeft: SIDE.left, paddingRight: SIDE.right }}
      aria-hidden
    >
      <div
        ref={plot}
        className={`relative touch-pan-y select-none ${onView ? "cursor-crosshair" : ""}`}
        style={{ height }}
        {...brush.handlers}
        onDoubleClick={() => axis.zoomed && onView?.(null)}
      >
        {brush.band && (
          <div
            className="pointer-events-none absolute inset-y-0 z-30 border-x border-white/40 bg-white/10"
            style={{
              left: `${brush.band.from * 100}%`,
              width: `${(brush.band.to - brush.band.from) * 100}%`,
            }}
          />
        )}
        {grid.map(
          (t) =>
            t > t0 && (
              <div
                key={t}
                className={`absolute inset-y-0 w-px ${hourStep && startsDay(t) ? "bg-white/20" : "bg-white/[0.07]"}`}
                style={{ left: pct(t) }}
              />
            ),
        )}
        {squeezed && (
          <>
            {/* the days to come: a dimmed band after "now", one hairline per day */}
            <div
              className="absolute inset-y-0 right-0 bg-white/[0.035]"
              style={{ left: pct(tNow) }}
            >
              <p className="mt-1.5 truncate text-center text-[11px] text-white/55">
                {axis.toGo}
              </p>
            </div>
            {axis.ahead.map((t) => (
              <div
                key={t}
                className="absolute inset-y-0 w-px bg-white/[0.12]"
                style={{ left: pct(t) }}
              />
            ))}
            <div
              className="absolute -top-1 bottom-0 border-l border-dashed border-white/45"
              style={{ left: pct(tNow) }}
            />
            <span
              className="absolute -top-5 -translate-x-1/2 text-[11px] text-white/70"
              style={{ left: pct(tNow) }}
            >
              now
            </span>
          </>
        )}
        {lanes.map((lane, row) => (
          <div
            key={lane.key}
            className="absolute inset-x-0"
            style={{ top: row * LANE, height: LANE }}
          >
            {/* the lane: its name in the margin, a hairline the dots sit on */}
            <span className="absolute top-1/2 right-full mr-2 -translate-y-1/2 text-[10px] whitespace-nowrap text-white/50">
              {lane.short}
            </span>
            <div className="absolute inset-x-0 top-1/2 h-px bg-white/[0.12]" />
            {lane.dots.map((c) => {
              const id = `${lane.key}:${c.from}`;
              const r = radius(c.n);
              return (
                <div
                  key={id}
                  className="absolute top-1/2 flex -translate-y-1/2 cursor-default items-center justify-center"
                  // a burst spread over time is a pill from its first event to its last, so its length tells how long it took
                  style={{
                    left: `calc(${axis.frac(c.from) * 100}% - ${Math.max(r, 9)}px)`,
                    width: `calc(${(axis.frac(c.to) - axis.frac(c.from)) * 100}% + ${2 * Math.max(r, 9)}px)`,
                    height: Math.max(2 * r, 18),
                    zIndex: active === id ? 20 : undefined,
                  }}
                  onMouseEnter={() => setActive(id)}
                  onMouseLeave={() => setActive((a) => (a === id ? null : a))}
                >
                  <span
                    className="flex items-center justify-center rounded-full font-mono text-[10px] font-semibold text-[#121212] tabular-nums ring-2 ring-[#121212]"
                    style={{
                      width: `calc(100% - ${2 * (Math.max(r, 9) - r)}px)`,
                      height: 2 * r,
                      background: lane.color,
                    }}
                  >
                    {c.n > 1 ? c.n : ""}
                  </span>
                  {active === id && !brush.dragging && (
                    <div
                      className={`pointer-events-none absolute bottom-full z-10 mb-2 w-max rounded-lg border border-white/15 bg-[#1c1c1c] px-3 py-2 text-xs shadow-xl ${
                        axis.frac(c.at) < 0.5 ? "left-1/2" : "right-1/2"
                      }`}
                    >
                      <p className="font-medium text-white">{when(c)}</p>
                      <p className="mt-1 flex items-center gap-2 text-white/70">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ background: lane.color }}
                        />
                        {lane.label}
                        <span className="ml-2 font-mono text-white tabular-nums">
                          {c.n}
                        </span>
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {/* x axis: the hour where a step begins (the day where a day begins), or the day under its band; the days to come by number */}
      <div className="relative mt-2 h-4 text-[11px]">
        {hourStep
          ? grid.map((t) => (
              <span
                key={t}
                className={`absolute whitespace-nowrap ${t === t0 ? "" : "-translate-x-1/2"} ${startsDay(t) ? "text-white/70" : "font-mono text-white/45 tabular-nums"}`}
                style={{ left: pct(t) }}
              >
                {startsDay(t) ? dayLabel(t) : hourLabel(t)}
              </span>
            ))
          : steps.map((t) => (
              <span
                key={t}
                className="absolute truncate text-center text-white/50"
                style={span(t, Math.min(t + stepMs, tDetail))}
              >
                {dayLabel(t)}
              </span>
            ))}
        {axis.ahead.map((t) => (
          <span
            key={t}
            className="absolute truncate text-center text-white/40 tabular-nums"
            style={span(t, Math.min(t + DAY, axis.t1))}
          >
            {new Date(t).toLocaleDateString(undefined, {
              day: "numeric",
              timeZone,
            })}
          </span>
        ))}
      </div>
    </div>
  );
}
