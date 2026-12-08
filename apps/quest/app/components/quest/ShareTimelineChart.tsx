import { useEffect, useMemo, useRef, useState } from 'react'

import type { ShareTimeline } from '@lib/quest/share-timeline'

const eyebrow = 'font-sans text-[11px] font-medium uppercase tracking-[0.14em] text-white/45'
const DAY = 24 * 60 * 60 * 1000

/**
 * One colour per entry, in a fixed order (the order the entries were
 * submitted), so an entry keeps its colour whatever its rank. Eight hues
 * validated on the dark card surface for lightness, colour-blind separation
 * and contrast; a ninth entry gets no line.
 */
const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
const SURFACE = '#121212'

const HEIGHT = 260
const M = { top: 14, right: 14, bottom: 26, left: 40 }

const pct = (share: number) => `${(Math.round(share * 1000) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`

/** The next round percentage above `n` (a share, 0–1), as a share. */
const niceTop = (n: number) => [0.1, 0.2, 0.25, 0.4, 0.5, 0.6, 0.8, 1].find((t) => t >= n - 1e-9) ?? 1

/**
 * Each entry's share of the members' vote over the quest's session, as step
 * lines: a share only moves when a member stakes, withdraws or flips. Hover
 * (or focus and use the arrow keys) reads every entry at one moment.
 */
export function ShareTimelineChart({ timeline, start, end, timeZone }: { timeline: ShareTimeline; start: Date; end: Date; timeZone?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(760)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [active, setActive] = useState<number | null>(null)
  // entries the reader hid by clicking their name in the legend
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) =>
    setHiddenIds((h) => {
      const next = new Set(h)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const { points } = timeline
  const final = points[points.length - 1]
  // at most eight lines: the entries with the highest final share, each keeping the colour of its submission order
  const drawable = useMemo(() => {
    const coloured = timeline.entries.map((e, i) => ({ ...e, color: COLORS[i % COLORS.length], order: i }))
    if (coloured.length <= COLORS.length) return coloured
    return [...coloured]
      .sort((a, b) => (final.shares[b.id] ?? 0) - (final.shares[a.id] ?? 0))
      .slice(0, COLORS.length)
      .sort((a, b) => a.order - b.order)
      .map((e, i) => ({ ...e, color: COLORS[i] }))
  }, [timeline.entries, final])
  const hidden = timeline.entries.length - drawable.length
  // the lines on the plot: the scale follows them, so hiding an outlier spreads the others
  const series = drawable.filter((s) => !hiddenIds.has(s.id))

  const values = points.flatMap((p) => series.map((s) => p.shares[s.id] ?? 0))
  const top = niceTop(Math.max(0.1, ...values))
  const low = Math.min(0, ...values)
  const bottom = low < 0 ? -niceTop(-low) : 0
  // the plot starts on the day of the first change: the days before it, with nothing staked, would only squeeze the rest
  const firstChange = points.length > 1 ? points[1].at.getTime() : start.getTime()
  const skipped = Math.max(0, Math.floor((firstChange - start.getTime()) / DAY))
  const t0 = start.getTime() + skipped * DAY
  const t1 = Math.max(end.getTime(), t0 + 1)
  const plotW = width - M.left - M.right
  const plotH = HEIGHT - M.top - M.bottom
  const x = (t: number) => M.left + ((Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0)) * plotW
  const y = (v: number) => M.top + ((top - v) / (top - bottom)) * plotH

  const yTicks = [...new Set([top, top / 2, 0, ...(bottom < 0 ? [bottom] : [])])]
  // one band per day shown, counted from the quest's start
  const days: Date[] = []
  for (let t = t0; t < t1; t += DAY) days.push(new Date(t))
  const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', timeZone })
  const moment = (d: Date) =>
    d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone }) +
    (timeZone === 'UTC' ? ' UTC' : '')

  // an entry has a line only from the moment it was submitted
  const path = ({ id, since }: { id: string; since: Date }) =>
    points
      .filter((p) => p.at.getTime() >= since.getTime())
      .map((p, i) => {
        const px = x(p.at.getTime())
        const py = y(p.shares[id] ?? 0)
        // step: hold the previous value until this point's instant, then move
        return i === 0 ? `M${px},${py}` : `H${px}V${py}`
      })
      .join('')
  const startOf = ({ id, since }: { id: string; since: Date }) => points.find((p) => p.at.getTime() >= since.getTime())
  /** The entries already submitted at this moment. */
  const submittedBy = (t: number) => series.filter((s) => s.since.getTime() <= t)

  const nearest = (clientX: number) => {
    const el = box.current
    if (!el) return null
    const px = clientX - el.getBoundingClientRect().left
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(x(p.at.getTime()) - px) < Math.abs(x(points[best].at.getTime()) - px)) best = i
    })
    return best
  }
  const at = active === null ? null : points[active]
  const atX = at ? x(at.at.getTime()) : 0

  if (points.length <= 2 && final.voters === 0) {
    return (
      <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/55">
        No member voted during the session: there is nothing to plot.
      </p>
    )
  }

  return (
    <div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-white/75">
        {drawable.map((s) => {
          const shown = !hiddenIds.has(s.id)
          return (
            <li key={s.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={shown}
                title={shown ? 'Hide this entry on the chart' : 'Show this entry on the chart'}
                onClick={() => toggle(s.id)}
                className={`flex min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left outline-none transition-opacity hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-ib-brand/40 ${shown ? '' : 'opacity-40'}`}
              >
                <span className="h-0.5 w-4 shrink-0 rounded-full" style={{ background: shown ? s.color : 'rgba(255,255,255,0.4)' }} aria-hidden />
                <span className={`max-w-[16rem] truncate ${shown ? '' : 'line-through'}`}>{s.label}</span>
                <span className="font-mono tabular-nums text-white/50">{pct(final.shares[s.id] ?? 0)}</span>
              </button>
            </li>
          )
        })}
      </ul>

      <div
        ref={box}
        className="relative mt-3 select-none outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/40"
        tabIndex={0}
        role="img"
        aria-label="Each entry’s share of the members’ vote over the quest’s session. The same figures are in the table after the chart."
        onPointerMove={(e) => setActive(nearest(e.clientX))}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          setActive((a) => Math.min(points.length - 1, Math.max(0, (a ?? points.length - 1) + (e.key === 'ArrowRight' ? 1 : -1))))
        }}
      >
        <svg width={width} height={HEIGHT} className="block" aria-hidden>
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke="#fff" strokeOpacity={t === 0 ? 0.2 : 0.07} />
              <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-white/40 font-mono text-[11px] tabular-nums">
                {Math.round(t * 100)}%
              </text>
            </g>
          ))}
          {days.map((d, i) => (
            <g key={d.getTime()}>
              {/* a hairline where each day begins; its label sits under the middle of the day */}
              {i > 0 && <line x1={x(d.getTime())} x2={x(d.getTime())} y1={M.top} y2={M.top + plotH} stroke="#fff" strokeOpacity={0.07} />}
              <text
                x={(x(d.getTime()) + x(Math.min(d.getTime() + DAY, t1))) / 2}
                y={HEIGHT - 8}
                textAnchor="middle"
                className="fill-white/50 text-[11px]"
              >
                {dayLabel(d)}
              </text>
            </g>
          ))}
          {at && <line x1={atX} x2={atX} y1={M.top} y2={M.top + plotH} stroke="#fff" strokeOpacity={0.35} />}
          {series.map((s) => (
            <path key={s.id} d={path(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {/* a small dot where an entry submitted during the session begins */}
          {series.map((s) => {
            const first = startOf(s)
            if (!first || s.since.getTime() <= t0) return null
            return <circle key={s.id} cx={x(first.at.getTime())} cy={y(first.shares[s.id] ?? 0)} r={3} fill={s.color} stroke={SURFACE} strokeWidth={1.5} />
          })}
          {/* end markers, and the values under the crosshair: a surface ring keeps overlapping dots apart */}
          {series.map((s) => (
            <circle key={s.id} cx={x(final.at.getTime())} cy={y(final.shares[s.id] ?? 0)} r={4} fill={s.color} stroke={SURFACE} strokeWidth={2} />
          ))}
          {at &&
            submittedBy(at.at.getTime()).map((s) => (
              <circle key={s.id} cx={atX} cy={y(at.shares[s.id] ?? 0)} r={4} fill={s.color} stroke={SURFACE} strokeWidth={2} />
            ))}
        </svg>
        {at && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-max max-w-[18rem] rounded-lg border border-white/15 bg-[#1c1c1c] px-3 py-2 text-xs shadow-xl"
            style={atX > width / 2 ? { right: width - atX + 12 } : { left: atX + 12 }}
          >
            <p className="font-medium text-white">{moment(at.at)}</p>
            <p className="mt-0.5 text-white/50">
              {at.voters} member{at.voters === 1 ? '' : 's'} had voted
            </p>
            {submittedBy(at.at.getTime())
              .sort((a, b) => (at.shares[b.id] ?? 0) - (at.shares[a.id] ?? 0))
              .map((s) => (
                <p key={s.id} className="mt-1 flex items-center justify-between gap-4 text-white/75">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                    <span className="truncate">{s.label}</span>
                  </span>
                  <span className="font-mono tabular-nums text-white">{pct(at.shares[s.id] ?? 0)}</span>
                </p>
              ))}
          </div>
        )}
      </div>

      {/* the same figures as a table, for screen readers: each entry's share at the end of each day */}
      <table className="sr-only">
        <caption>Each entry’s share of the members’ vote at the end of each day</caption>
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
                const until = Math.min(d.getTime() + DAY, t1)
                const last = [...points].reverse().find((p) => p.at.getTime() <= until) ?? points[0]
                // a running quest: the days that have not begun have no figure yet
                if (d.getTime() > final.at.getTime()) return <td key={d.getTime()}>not yet</td>
                return <td key={d.getTime()}>{s.since.getTime() > until ? 'not submitted' : pct(last.shares[s.id] ?? 0)}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <p className={`mt-3 normal-case tracking-normal ${eyebrow.replace('uppercase ', '').replace('tracking-[0.14em] ', '')}`}>
        {hidden > 0 && `${hidden} more entr${hidden > 1 ? 'ies are' : 'y is'} not drawn: the eight with the highest final share are. `}
        {skipped > 0 && `No member staked ${skipped > 1 ? `during the first ${skipped} days` : 'on the first day'}: the chart starts on ${dayLabel(new Date(t0))}. `}
        Click an entry’s name to hide or show its line. Replayed from the stakes and withdrawals in the activity log, so a figure can differ slightly from the {final.at.getTime() < end.getTime() ? 'live count' : 'count at the close'}.
      </p>
    </div>
  )
}
