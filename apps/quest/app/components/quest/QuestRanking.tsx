import type { GetTriplesWithPositionsData } from '@lib/intuition'
import { CURRENCY_SYMBOL } from '@consts/general'
import { useQuestStandings } from '@lib/quest/standings'
import { Link, useSearchParams } from '@remix-run/react'
import { formatEther } from 'viem'

type Perspective = 'global' | 'members'

const fmt = (n: number, d = 2) => n.toLocaleString(undefined, { maximumFractionDigits: d })
const BARS = ['bg-ib-brand', 'bg-ib-brand/60', 'bg-ib-brand/30']

/**
 * Ranking of a quest's entries, from two perspectives:
 *  - Global: everyone's stakes, net TRUST (FOR − AGAINST).
 *  - Intuition.box members: one member = one vote of 100% (standings.ts). This
 *    is the ranking that decides the reward split on the details page.
 */
export function QuestRanking({
  questId,
  triplesData,
}: {
  questId: string
  triplesData: GetTriplesWithPositionsData | undefined
}) {
  // kept in the URL (?view=members) so a perspective can be linked to
  const [params, setParams] = useSearchParams()
  const perspective: Perspective = params.get('view') === 'members' ? 'members' : 'global'
  const setPerspective = (p: Perspective) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (p === 'members') next.set('view', 'members')
        else next.delete('view')
        return next
      },
      { replace: true, preventScrollReset: true },
    )
  const members = useQuestStandings(questId)

  const global = (triplesData?.triples ?? [])
    .map((t) => {
      const pro = BigInt(t.term?.vaults[0]?.total_assets ?? '0')
      const con = BigInt(t.counter_term?.vaults[0]?.total_assets ?? '0')
      return {
        id: t.term_id,
        label: t.subject?.label ?? 'Untitled entry',
        net: Number(formatEther(pro - con)),
        voters:
          (t.term?.vaults[0]?.position_count ?? 0) + (t.counter_term?.vaults[0]?.position_count ?? 0),
      }
    })
    .sort((a, b) => b.net - a.net)

  return (
    <section className="rounded-2xl border border-white/10 bg-ib-card p-5 md:p-6" aria-labelledby="ranking-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="ranking-title" className="text-xl font-bold text-white">
          Ranking
        </h2>
        <label className="flex items-center gap-2 text-sm text-white/60">
          Perspective
          <select
            value={perspective}
            onChange={(e) => setPerspective(e.target.value as Perspective)}
            className="rounded-full border border-white/10 bg-ib-black px-3 py-1.5 text-sm text-white focus:border-ib-brand/50 focus:outline-none focus:ring-2 focus:ring-ib-brand/30"
          >
            <option value="global">Global: everyone</option>
            <option value="members">Intuition.box members</option>
          </select>
        </label>
      </div>

      <p className="mt-2 text-sm text-white/55">
        {perspective === 'global' ? (
          <>Everyone&apos;s stakes, in {CURRENCY_SYMBOL}: FOR minus AGAINST. More stake, more weight.</>
        ) : (
          <>
            One member, one vote: each member&apos;s stakes count as 100% in total,
            whatever the amount. {members.memberVoters} of {members.members.length}{' '}
            members voted. This ranking decides the{' '}
            <Link to="../details" relative="path" className="text-ib-brand hover:underline">
              reward split
            </Link>
            .
          </>
        )}
      </p>

      <ol className="mt-4 divide-y divide-white/5">
        {perspective === 'global' ? (
          global.length ? (
            global.map((e, i) => (
              <Row key={e.id} rank={i + 1} label={e.label} voters={e.voters}>
                <span className={e.net < 0 ? 'text-ib-orange' : 'text-white/90'}>
                  {e.net > 0 ? '+' : ''}
                  {fmt(e.net, 4)} <span className="text-white/50">{CURRENCY_SYMBOL}</span>
                </span>
              </Row>
            ))
          ) : (
            <Empty />
          )
        ) : members.isLoading ? (
          <li className="py-4 text-sm text-white/50">Counting member votes…</li>
        ) : members.error ? (
          <li className="py-4 text-sm text-ib-red">Member votes couldn’t be counted.</li>
        ) : members.standings.length ? (
          members.standings.map((s) => (
            <Row
              key={s.tripleId}
              rank={s.rank}
              label={s.label}
              voters={s.voters}
              dot={s.split > 0 ? BARS[s.rank - 1] : undefined}
            >
              <span className="text-white/90">
                {fmt(s.score)} <span className="text-white/50">vote{s.score === 1 ? '' : 's'}</span>
              </span>
              <span className="w-12 text-right text-xs text-white/45">
                {s.split > 0 ? `${Math.round(s.split * 100)}%` : '—'}
              </span>
            </Row>
          ))
        ) : (
          <Empty />
        )}
      </ol>
    </section>
  )
}

function Row({
  rank,
  label,
  voters,
  dot,
  children,
}: {
  rank: number
  label: string
  voters: number
  dot?: string
  children: React.ReactNode
}) {
  return (
    <li className="flex items-center justify-between gap-4 py-2.5">
      <span className="flex min-w-0 items-center gap-3">
        <span className="w-6 shrink-0 text-right font-mono text-sm tabular-nums text-white/45">{rank}</span>
        {dot && <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />}
        <span className="truncate text-white/90">{label}</span>
      </span>
      <span className="flex shrink-0 items-baseline gap-4 font-mono text-sm tabular-nums">
        <span className="text-xs text-white/40">
          {voters} voter{voters === 1 ? '' : 's'}
        </span>
        {children}
      </span>
    </li>
  )
}

function Empty() {
  return <li className="py-4 text-sm text-white/50">No votes yet.</li>
}
