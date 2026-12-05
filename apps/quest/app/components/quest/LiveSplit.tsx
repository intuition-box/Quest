import type { QuestStatus } from '@lib/hooks/useQuests'
import { useQuestStandings } from '@lib/quest/standings'
import { Link } from '@remix-run/react'

const BARS = ['bg-ib-brand', 'bg-ib-brand/60', 'bg-ib-brand/30']
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 })
const pct = (n: number) => `${Math.round(n * 100)}%`

/**
 * Winner split computed from member votes (see lib/quest/standings.ts):
 * top 3 entries share `total` in proportion to their member scores.
 */
export function LiveSplit({
  questId,
  total,
  unit,
  status,
}: {
  questId: string
  total: number
  unit: string
  status: QuestStatus
}) {
  const { standings, members, memberVoters, isLoading, error } = useQuestStandings(questId)
  const winners = standings.filter((s) => s.split > 0)
  const final = status === 'past'

  if (isLoading) return <p className="mt-5 text-sm text-white/50">Counting member votes…</p>
  if (error) return <p className="mt-5 text-sm text-ib-red">Votes couldn’t be counted.</p>

  return (
    <div className="mt-5">
      <p className="text-sm text-white/60">
        {final ? 'Final split' : 'Live split'}: {memberVoters} of {members.length} members
        voted. Each member counts once, however much they stake, and the top 3
        entries share the reward by their share of member votes.
      </p>

      {winners.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/55">
          No member votes yet.{' '}
          <Link to="../vote" relative="path" className="text-ib-brand hover:underline">
            Vote on the entries
          </Link>
        </p>
      ) : (
        <>
          <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-white/10" aria-hidden>
            {winners.map((w, i) => (
              <div
                key={w.tripleId}
                className={`${BARS[i]} border-r-2 border-ib-card last:border-r-0`}
                style={{ width: `${w.split * 100}%` }}
              />
            ))}
          </div>
          <ol className="mt-4 divide-y divide-white/5">
            {standings.map((s) => {
              const won = s.split > 0
              return (
                <li key={s.tripleId} className="flex items-center justify-between gap-4 py-2.5">
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${won ? BARS[s.rank - 1] : 'bg-white/15'}`}
                    />
                    <span className={`truncate ${won ? 'text-white/90' : 'text-white/50'}`}>
                      {s.label}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-xs text-white/45" title="Member votes (one member = 1)">
                      {fmt(s.score)} vote{s.score === 1 ? '' : 's'}
                    </span>
                    {won ? (
                      <>
                        <span className="text-white/90">
                          {fmt(total * s.split)} <span className="text-white/50">{unit}</span>
                        </span>
                        <span className="w-10 text-right text-xs text-white/45">{pct(s.split)}</span>
                      </>
                    ) : (
                      <span className="w-[7.5rem] text-right text-xs text-white/35">—</span>
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </div>
  )
}
