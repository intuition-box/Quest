import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  DAY,
  sessionAxis,
  type AxisView,
} from "@intuition-box/core/quests/session-axis";
import type { ShareTimeline } from "@intuition-box/core/quests/share-timeline";

import { useTimeBrush } from "./use-time-brush";

const eyebrow =
  "font-sans text-xs font-medium uppercase tracking-widest text-subtle";
/**
 * One colour per entry, in a fixed order (the order the entries were
 * submitted), so an entry keeps its colour whatever its rank. Eight hues
 * validated on the dark card surface for lightness, colour-blind separation
 * and contrast; a ninth entry gets no line.
 */
const COLORS = [
  "var(--wave-blue-500)",
  "var(--wave-orange-500)",
  "var(--wave-teal-500)",
  "var(--wave-yellow-500)",
  "var(--wave-pink-500)",
  "var(--wave-green-500)",
  "var(--wave-purple-500)",
  "var(--wave-red-500)",
];
/** The card behind the chart: dots are cut out of the lines in its color. */
const SURFACE = "var(--surface)";

const HEIGHT = 260;
const M = { top: 22, right: 14, bottom: 26, left: 40 };

const pct = (share: number) =>
  `${(Math.round(share * 1000) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;

/** The next round percentage above `n` (a share, 0–1), as a share. */
const niceTop = (n: number) =>
  [0.1, 0.2, 0.25, 0.4, 0.5, 0.6, 0.8, 1].find((t) => t >= n - 1e-9) ?? 1;

/**
 * Each entry's share of the members' vote over the quest's session, as step
 * lines: a share only moves when a member stakes, withdraws or flips. Hover
 * (or focus and use the arrow keys) reads every entry at one moment.
 */
export function ShareTimelineChart({
  timeline,
  start,
  end,
  timeZone,
  view,
  onView,
}: {
  timeline: ShareTimeline;
  start: Date;
  end: Date;
  timeZone?: string;
  /** the timeframe the reader zoomed into, shared with the Overview's other chart */
  view?: AxisView | null;
  /** a timeframe was selected by dragging on the plot (null: back to the whole session) */
  onView?: (view: AxisView | null) => void;
}) {
  const clip = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(320, Math.floor(e.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [active, setActive] = useState<number | null>(null);
  // entries the reader hid by clicking their name in the legend
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setHiddenIds((h) => {
      const next = new Set(h);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const { points } = timeline;
  const final = points[points.length - 1];
  // at most eight lines: the entries with the highest final share, each keeping the colour of its submission order
  const drawable = useMemo(() => {
    const coloured = timeline.entries.map((e, i) => ({
      ...e,
      color: COLORS[i % COLORS.length],
      order: i,
    }));
    if (coloured.length <= COLORS.length) return coloured;
    return [...coloured]
      .sort((a, b) => (final.shares[b.id] ?? 0) - (final.shares[a.id] ?? 0))
      .slice(0, COLORS.length)
      .sort((a, b) => a.order - b.order)
      .map((e, i) => ({ ...e, color: COLORS[i] }));
  }, [timeline.entries, final]);
  const hidden = timeline.entries.length - drawable.length;
  // the lines on the plot: the scale follows them, so hiding an outlier spreads the others
  const series = drawable.filter((s) => !hiddenIds.has(s.id));

  // the time axis the Overview's charts share: it starts on the day of the first change, and squeezes the days to come
  const axis = sessionAxis({
    start,
    end,
    now: final.at,
    firstActivity: points.length > 1 ? points[1].at : undefined,
    view,
  });
  const { t0, t1, tNow, skipped, squeezed, tDetail, hourStep, toGo, zoomed } =
    axis;
  // zoomed: the scale follows what the timeframe shows, the state it opens on included
  const before = points.filter((p) => p.at.getTime() <= t0);
  const shown = zoomed
    ? [
        ...before.slice(-1),
        ...points.filter((p) => p.at.getTime() > t0 && p.at.getTime() <= t1),
      ]
    : points;
  const values = shown.flatMap((p) => series.map((s) => p.shares[s.id] ?? 0));
  const top = niceTop(Math.max(0.1, ...values));
  const low = Math.min(0, ...values);
  const bottom = low < 0 ? -niceTop(-low) : 0;
  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const x = (t: number) => M.left + axis.frac(t) * plotW;
  const xNow = x(tNow);
  const y = (v: number) => M.top + ((top - v) / (top - bottom)) * plotH;

  const yTicks = [
    ...new Set([top, top / 2, 0, ...(bottom < 0 ? [bottom] : [])]),
  ];
  // the days of the session, for the table: whatever the zoom
  const days: Date[] = [];
  for (let t = axis.origin; t < end.getTime(); t += DAY) days.push(new Date(t));
  const dayLabel = (d: Date) =>
    d.toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      timeZone,
    });
  // under about two days on the plot, a day is too wide to read a moment from: hour gridlines, counted from the start of the first day
  const hours = hourStep
    ? [
        ...axis.steps,
        ...(axis.steps.length &&
        axis.steps[axis.steps.length - 1] + axis.stepMs <= tDetail
          ? [axis.steps[axis.steps.length - 1] + axis.stepMs]
          : []),
      ].map((t) => new Date(t))
    : [];
  // the days to come, on the squeezed part
  const ahead = axis.ahead.map((t) => new Date(t));
  const hourLabel = (d: Date) =>
    d.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    });
  const startsDay = (d: Date) => (d.getTime() - axis.origin) % DAY === 0;
  const moment = (d: Date) =>
    d.toLocaleString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }) + (timeZone === "UTC" ? " UTC" : "");

  // an entry has a line only from the moment it was submitted
  const path = ({ id, since }: { id: string; since: Date }) =>
    points
      .filter((p) => p.at.getTime() >= since.getTime())
      .map((p, i) => {
        const px = x(p.at.getTime());
        const py = y(p.shares[id] ?? 0);
        // step: hold the previous value until this point's instant, then move
        return i === 0 ? `M${px},${py}` : `H${px}V${py}`;
      })
      .join("");
  const startOf = ({ since }: { id: string; since: Date }) =>
    points.find((p) => p.at.getTime() >= since.getTime());
  /** The entries already submitted at this moment. */
  const submittedBy = (t: number) =>
    series.filter((s) => s.since.getTime() <= t);

  const inView = (t: number) => !zoomed || (t >= t0 && t <= t1);
  const nearest = (clientX: number) => {
    const el = box.current;
    if (!el) return null;
    const px = clientX - el.getBoundingClientRect().left;
    let best: number | null = null;
    points.forEach((p, i) => {
      if (!inView(p.at.getTime())) return;
      if (
        best === null ||
        Math.abs(x(p.at.getTime()) - px) <
          Math.abs(x(points[best].at.getTime()) - px)
      )
        best = i;
    });
    return best;
  };
  const brush = useTimeBrush({
    axis,
    plot: () =>
      box.current
        ? {
            left: box.current.getBoundingClientRect().left + M.left,
            width: plotW,
          }
        : null,
    onSelect: onView,
  });
  const at =
    active === null || brush.dragging || !inView(points[active].at.getTime())
      ? null
      : points[active];
  const atX = at ? x(at.at.getTime()) : 0;

  if (points.length <= 2 && final.voters === 0) {
    return (
      <p className="mt-4 rounded-lg border border-dashed border-edge px-4 py-6 text-center text-sm text-muted">
        No member voted during the session: there is nothing to plot.
      </p>
    );
  }

  return (
    <div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted">
        {drawable.map((s) => {
          const shown = !hiddenIds.has(s.id);
          return (
            <li key={s.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={shown}
                title={
                  shown
                    ? "Hide this entry on the chart"
                    : "Show this entry on the chart"
                }
                onClick={() => toggle(s.id)}
                className={`flex min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left outline-hidden transition-opacity hover:bg-highlighted focus-visible:ring-2 focus-visible:ring-focus/50 ${shown ? "" : "opacity-40"}`}
              >
                <span
                  className="h-0.5 w-4 shrink-0 rounded-full"
                  style={{
                    background: shown ? s.color : "var(--subtle)",
                  }}
                  aria-hidden
                />
                <span
                  className={`max-w-64 truncate ${shown ? "" : "line-through"}`}
                >
                  {s.label}
                </span>
                <span className="font-mono text-muted tabular-nums">
                  {pct(final.shares[s.id] ?? 0)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div
        ref={box}
        className={`relative mt-3 touch-pan-y outline-hidden select-none focus-visible:ring-2 focus-visible:ring-focus/50 ${onView ? "cursor-crosshair" : ""}`}
        tabIndex={0}
        // the arrow keys move along the points: a slider over the session
        role="slider"
        aria-label="Each entry’s share of the members’ vote over the quest’s session. The same figures are in the table after the chart."
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuenow={active ?? points.length - 1}
        aria-valuetext={`${moment(points[active ?? points.length - 1].at)}: ${points[active ?? points.length - 1].voters} members had voted`}
        {...brush.handlers}
        onPointerMove={(e) => {
          brush.handlers.onPointerMove(e);
          setActive(nearest(e.clientX));
        }}
        onPointerLeave={() => setActive(null)}
        onDoubleClick={() => zoomed && onView?.(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          setActive((a) =>
            Math.min(
              points.length - 1,
              Math.max(
                0,
                (a ?? points.length - 1) + (e.key === "ArrowRight" ? 1 : -1),
              ),
            ),
          );
        }}
      >
        <svg width={width} height={HEIGHT} className="block" aria-hidden>
          {yTicks.map((t) => (
            <g key={t}>
              <line
                x1={M.left}
                x2={width - M.right}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--contrast)"
                strokeOpacity={t === 0 ? 0.2 : 0.07}
              />
              <text
                x={M.left - 8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-subtle font-mono text-xs tabular-nums"
              >
                {Math.round(t * 100)}%
              </text>
            </g>
          ))}
          {hourStep
            ? hours.map((d) => (
                <g key={d.getTime()}>
                  {d.getTime() > t0 && (
                    <line
                      x1={x(d.getTime())}
                      x2={x(d.getTime())}
                      y1={M.top}
                      y2={M.top + plotH}
                      stroke="var(--contrast)"
                      strokeOpacity={startsDay(d) ? 0.2 : 0.07}
                    />
                  )}
                  {/* the day where it begins, the hour elsewhere */}
                  <text
                    x={x(d.getTime())}
                    y={HEIGHT - 8}
                    textAnchor={d.getTime() === t0 ? "start" : "middle"}
                    className={`text-xs ${startsDay(d) ? "fill-muted" : "fill-subtle font-mono tabular-nums"}`}
                  >
                    {startsDay(d) ? dayLabel(d) : hourLabel(d)}
                  </text>
                </g>
              ))
            : axis.steps
                .map((t) => new Date(t))
                .map((d) => (
                  <g key={d.getTime()}>
                    {/* a hairline where each day begins; its label sits under the middle of the day */}
                    {d.getTime() > t0 && (
                      <line
                        x1={x(d.getTime())}
                        x2={x(d.getTime())}
                        y1={M.top}
                        y2={M.top + plotH}
                        stroke="var(--contrast)"
                        strokeOpacity={0.07}
                      />
                    )}
                    <text
                      x={
                        (x(d.getTime()) +
                          x(Math.min(d.getTime() + DAY, tDetail))) /
                        2
                      }
                      y={HEIGHT - 8}
                      textAnchor="middle"
                      className="fill-muted text-xs"
                    >
                      {dayLabel(d)}
                    </text>
                  </g>
                ))}
          {squeezed && (
            <g>
              {/* the days to come: a dimmed band after "now", one hairline per day */}
              <rect
                x={xNow}
                y={M.top}
                width={M.left + plotW - xNow}
                height={plotH}
                fill="var(--contrast)"
                fillOpacity={0.035}
              />
              <line
                x1={xNow}
                x2={xNow}
                y1={M.top - 4}
                y2={M.top + plotH}
                stroke="var(--contrast)"
                strokeOpacity={0.45}
                strokeDasharray="3 3"
              />
              <text
                x={xNow}
                y={M.top - 7}
                textAnchor="middle"
                className="fill-muted text-xs"
              >
                now
              </text>
              <text
                x={(xNow + M.left + plotW) / 2}
                y={M.top + 16}
                textAnchor="middle"
                className="fill-muted text-xs"
              >
                {toGo}
              </text>
              {ahead.map((d) => {
                const from = x(d.getTime());
                const to = x(Math.min(d.getTime() + DAY, t1));
                return (
                  <g key={d.getTime()}>
                    <line
                      x1={from}
                      x2={from}
                      y1={M.top}
                      y2={M.top + plotH}
                      stroke="var(--contrast)"
                      strokeOpacity={0.12}
                    />
                    {to - from >= 16 && (
                      <text
                        x={(from + to) / 2}
                        y={HEIGHT - 8}
                        textAnchor="middle"
                        className="fill-subtle text-xs tabular-nums"
                      >
                        {d.toLocaleDateString(undefined, {
                          day: "numeric",
                          timeZone,
                        })}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}
          <defs>
            <clipPath id={clip}>
              <rect x={M.left} y={0} width={plotW} height={HEIGHT} />
            </clipPath>
          </defs>
          {/* zoomed, the lines run past the plot's sides: they are cut there */}
          <g clipPath={zoomed ? `url(#${clip})` : undefined}>
            {at && (
              <line
                x1={atX}
                x2={atX}
                y1={M.top}
                y2={M.top + plotH}
                stroke="var(--contrast)"
                strokeOpacity={0.35}
              />
            )}
            {series.map((s) => (
              <path
                key={s.id}
                d={path(s)}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
            {/* a small dot where an entry submitted during the session begins */}
            {series.map((s) => {
              const first = startOf(s);
              if (!first || s.since.getTime() <= t0) return null;
              return (
                <circle
                  key={s.id}
                  cx={x(first.at.getTime())}
                  cy={y(first.shares[s.id] ?? 0)}
                  r={3}
                  fill={s.color}
                  stroke={SURFACE}
                  strokeWidth={1.5}
                />
              );
            })}
            {/* end markers, and the values under the crosshair: a surface ring keeps overlapping dots apart */}
            {series.map((s) => (
              <circle
                key={s.id}
                cx={x(final.at.getTime())}
                cy={y(final.shares[s.id] ?? 0)}
                r={4}
                fill={s.color}
                stroke={SURFACE}
                strokeWidth={2}
              />
            ))}
            {at &&
              submittedBy(at.at.getTime()).map((s) => (
                <circle
                  key={s.id}
                  cx={atX}
                  cy={y(at.shares[s.id] ?? 0)}
                  r={4}
                  fill={s.color}
                  stroke={SURFACE}
                  strokeWidth={2}
                />
              ))}
          </g>
          {brush.band && (
            <rect
              x={M.left + brush.band.from * plotW}
              y={M.top}
              width={(brush.band.to - brush.band.from) * plotW}
              height={plotH}
              fill="var(--contrast)"
              fillOpacity={0.1}
              stroke="var(--contrast)"
              strokeOpacity={0.4}
            />
          )}
        </svg>
        {at && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-max max-w-72 rounded-lg border border-edge bg-elevated px-3 py-2 text-xs shadow-lg"
            style={
              atX > width / 2 ? { right: width - atX + 12 } : { left: atX + 12 }
            }
          >
            <p className="font-medium text-contrast">{moment(at.at)}</p>
            <p className="mt-0.5 text-muted">
              {at.voters} member{at.voters === 1 ? "" : "s"} had voted
            </p>
            {submittedBy(at.at.getTime())
              .sort((a, b) => (at.shares[b.id] ?? 0) - (at.shares[a.id] ?? 0))
              .map((s) => (
                <p
                  key={s.id}
                  className="mt-1 flex items-center justify-between gap-4 text-muted"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: s.color }}
                    />
                    <span className="truncate">{s.label}</span>
                  </span>
                  <span className="font-mono text-contrast tabular-nums">
                    {pct(at.shares[s.id] ?? 0)}
                  </span>
                </p>
              ))}
          </div>
        )}
      </div>

      {/* the same figures as a table, for screen readers: each entry's share at the end of each day */}
      <table className="sr-only">
        <caption>
          Each entry’s share of the members’ vote at the end of each day
        </caption>
        <thead>
          <tr>
            <th scope="col">Entry</th>
            {days.map((d) => (
              <th key={d.getTime()} scope="col">
                {dayLabel(d)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {drawable.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.label}</th>
              {days.map((d) => {
                const until = Math.min(d.getTime() + DAY, end.getTime());
                const last =
                  [...points].reverse().find((p) => p.at.getTime() <= until) ??
                  points[0];
                // a running quest: the days that have not begun have no figure yet
                if (d.getTime() > final.at.getTime())
                  return <td key={d.getTime()}>not yet</td>;
                return (
                  <td key={d.getTime()}>
                    {s.since.getTime() > until
                      ? "not submitted"
                      : pct(last.shares[s.id] ?? 0)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <p
        className={`mt-3 tracking-normal normal-case ${eyebrow.replace("uppercase ", "").replace("tracking-widest ", "")}`}
      >
        {hidden > 0 &&
          `${hidden} more entr${hidden > 1 ? "ies are" : "y is"} not drawn: the eight with the highest final share are. `}
        {!zoomed &&
          skipped > 0 &&
          `No member staked ${skipped > 1 ? `during the first ${skipped} days` : "on the first day"}: the chart starts on ${dayLabel(new Date(t0))}. `}
        {zoomed &&
          `Zoomed on ${moment(new Date(t0))} to ${moment(new Date(t1))}: double-click the chart to see the whole session again. `}
        {!zoomed &&
          onView &&
          "Drag across the chart to zoom into a timeframe. "}
        {squeezed &&
          `The quest is running: the time so far takes most of the width${timeZone === "UTC" ? " (UTC)" : ""}, and the days to come, up to ${dayLabel(end)}, are squeezed on the right. `}
        Click an entry’s name to hide or show its line. Replayed from the stakes
        and withdrawals in the activity log, so a figure can differ slightly
        from the{" "}
        {final.at.getTime() < end.getTime()
          ? "live count"
          : "count at the close"}
        .
      </p>
    </div>
  );
}
