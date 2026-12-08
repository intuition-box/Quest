import { useMemo, useState } from 'react'

import { useActivityFeed } from '@lib/hooks/useActivityFeed'
import { useQuestOutcome } from '@lib/hooks/useQuestOutcome'
import { participation } from '@lib/quest/participation'
import { shareTimeline } from '@lib/quest/share-timeline'
import { Link } from '@remix-run/react'

import { ShareTimelineChart } from './ShareTimelineChart'

const eyebrow = 'font-sans text-[11px] font-medium uppercase tracking-[0.14em] text-white/45'

/**
 * The three kinds of activity, in a fixed order and colour. The colours are
 * the brand's purple, mint and orange stepped down for a dark surface:
 * validated on #121212 for lightness, colour-blind separation and contrast.
 */
const SERIES = [
  { key: 'submitted', label: 'Entries submitted', one: 'entry submitted', color: '#8787F0' },
  { key: 'voted', label: 'Stakes placed', one: 'stake placed', color: '#4DB38D' },
  { key: 'flipped', label: 'Stakes flipped', one: 'stake flipped', color: '#E56A33' },
] as const

const PLOT_HEIGHT = 168
const GAP = 2

/** The axis maximum: the next round number above the tallest column. */
const niceMax = (n: number) => {
  if (n <= 4) return 4
  const pow = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 4, 5, 10].map((m) => m * pow).find((m) => m >= n) ?? 10 * pow
}

/** Enough events to hold a whole quest's session. */
const EVENTS = 2000

/**
 * The participation in a running or ended quest (Overview): how many entries, from how
 * many people, how many voters and members, and what happened on each day of
 * the session: entries coming in, stakes placed on them, stakes flipped.
 */
export function QuestParticipation({ questId, start, end, timeZone }: { questId: string; start: Date; end: Date; timeZone?: string }) {
  const feed = useActivityFeed({ questId, limit: EVENTS })
  const outcome = useQuestOutcome({ questId, end })
  const data = useMemo(() => participation(feed.events, { start, end, timeZone }), [feed.events, start, end, timeZone])
  const timeline = useMemo(
    // a running quest is replayed up to now: its lines stop there, the axis still covers the whole session
    () => shareTimeline(feed.events, { members: outcome.members, start, end: new Date(Math.min(Date.now(), end.getTime())) }),
    [feed.events, outcome.members, start, end],
  )
  const [active, setActive] = useState<number | null>(null)

  const totals = data.days.map((d) => d.submitted + d.voted + d.flipped)
  const max = niceMax(Math.max(0, ...totals))
  const ticks = [max, max / 2, 0]
  const dayLabel = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', timeZone: 'UTC' })
  const fullDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
  const empty = totals.every((t) => t === 0)

  const tiles = [
    { label: 'Entries', value: String(data.applications) },
    { label: 'Applicants', value: String(data.applicants) },
    { label: 'Voters', value: String(data.voters) },
    { label: 'Members who voted', value: outcome.isLoading ? '—' : `${outcome.memberVoters} / ${outcome.memberCount}` },
  ]

  return (
    <section aria-labelledby="participation-title" className="rounded-2xl border border-white/10 bg-ib-card p-4 text-white shadow sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="participation-title" className="text-xl font-bold">
          Participation
        </h2>
        <Link to="../activity" relative="path" className="text-sm text-ib-brand hover:text-ib-brand/80">
          See the activity log →
        </Link>
      </div>

      {feed.loading ? (
        <p className="mt-6 text-sm text-white/50" role="status">
          Reading the quest’s activity…
        </p>
      ) : feed.status === 'error' && feed.events.length === 0 ? (
        <p className="mt-6 text-sm text-ib-red">The quest’s activity couldn’t be loaded. Refresh the page to try again.</p>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.label} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <dt className={eyebrow}>{t.label}</dt>
                <dd className="mt-1 font-mono text-3xl font-semibold tabular-nums">{t.value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-8 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <h3 className={eyebrow}>Activity per day{timeZone === 'UTC' ? ' (UTC)' : ''}</h3>
            <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-white/70">
              {SERIES.map((s) => (
                <li key={s.key} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
                  {s.label}
                </li>
              ))}
            </ul>
          </div>

          {empty ? (
            <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/55">
              Nothing happened on this quest during its session.
            </p>
          ) : (
            <div className="mt-4 flex gap-3" aria-hidden>
              {/* y axis: clean ticks, recessive */}
              <div className="relative w-6 shrink-0 font-mono text-[11px] tabular-nums text-white/40" style={{ height: PLOT_HEIGHT }}>
                {ticks.map((t) => (
                  <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: PLOT_HEIGHT - (t / max) * PLOT_HEIGHT }}>
                    {t}
                  </span>
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <div className="relative" style={{ height: PLOT_HEIGHT }}>
                  {ticks.map((t) => (
                    <div
                      key={t}
                      className={`absolute inset-x-0 h-px ${t === 0 ? 'bg-white/20' : 'bg-white/[0.07]'}`}
                      style={{ top: PLOT_HEIGHT - (t / max) * PLOT_HEIGHT }}
                    />
                  ))}
                  <div className="absolute inset-0 flex">
                    {data.days.map((d, i) => {
                      const segments = SERIES.map((s) => ({ ...s, n: d[s.key] })).filter((s) => s.n > 0)
                      const unit = (PLOT_HEIGHT - GAP * Math.max(0, segments.length - 1)) / max
                      return (
                        <div
                          key={d.day.getTime()}
                          className="relative flex flex-1 cursor-default flex-col items-center justify-end"
                          onMouseEnter={() => setActive(i)}
                          onMouseLeave={() => setActive((a) => (a === i ? null : a))}
                        >
                          {active === i && <div className="absolute inset-y-0 left-1 right-1 rounded-md bg-white/[0.04]" />}
                          {totals[i] > 0 && <span className="relative mb-1 font-mono text-[11px] tabular-nums text-white/70">{totals[i]}</span>}
                          {/* stacked column: 2px surface gap between segments, rounded only at the data end */}
                          <div className="relative flex w-6 flex-col-reverse" style={{ gap: GAP }}>
                            {segments.map((s, k) => (
                              <div
                                key={s.key}
                                style={{ height: Math.max(2, s.n * unit), background: s.color }}
                                className={k === segments.length - 1 ? 'rounded-t-[4px]' : ''}
                              />
                            ))}
                          </div>
                          {active === i && (
                            <div
                              className={`pointer-events-none absolute bottom-full z-10 mb-2 w-max rounded-lg border border-white/15 bg-[#1c1c1c] px-3 py-2 text-xs shadow-xl ${
                                i < data.days.length / 2 ? 'left-1/2' : 'right-1/2'
                              }`}
                            >
                              <p className="font-medium text-white">{fullDay(d.day)}</p>
                              {SERIES.map((s) => (
                                <p key={s.key} className="mt-1 flex items-center justify-between gap-4 text-white/70">
                                  <span className="flex items-center gap-2">
                                    <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                                    {s.label}
                                  </span>
                                  <span className="font-mono tabular-nums text-white">{d[s.key]}</span>
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
                <div className="mt-2 flex text-center text-[11px] text-white/50">
                  {data.days.map((d) => (
                    <span key={d.day.getTime()} className="flex-1 truncate">
                      {dayLabel(d.day)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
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

          <p className="mt-4 text-xs text-white/45">
            A stake placed is one entry staked on, FOR or AGAINST: a vote spread over three entries counts three. A flip moves a stake to the
            other side of an entry. Only what happened during the session is counted.
          </p>

          <h3 className={`mt-8 ${eyebrow}`}>Each entry’s share of the members’ vote{timeZone === 'UTC' ? ' (UTC)' : ''}</h3>
          {outcome.isLoading ? (
            <p className="mt-4 text-sm text-white/50" role="status">
              Reading the members…
            </p>
          ) : (
            <ShareTimelineChart timeline={timeline} start={start} end={end} timeZone={timeZone} />
          )}
        </>
      )}
    </section>
  )
}
