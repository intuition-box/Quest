import { ActivityFeed } from '@components/activity/ActivityFeed'
import { Suspense, useState } from 'react'

import { Skeleton } from '@0xintuition/buildproof_ui'

import { SimpleQuestInfo } from '@components/quest/SimpleQuestInfo'
import { Countdown } from '@components/quest/Countdown'
import { QuestPhaseNote } from '@components/quest/QuestPhaseNote'
import { QuestParticipation } from '@components/quest/QuestParticipation'
import { QuestRecap } from '@components/quest/QuestRecap'
import { ProposalSupport } from '@components/quest/ProposalSupport'
import { SubmitEntry } from '@components/quest/SubmitEntry'
import { questSchedule, useQuestAtom } from '@lib/hooks/useQuests'
import { questReward } from '@lib/quest/reward'
import { StakeDistribution } from '@components/vote/StakeDistribution'
import { useQuestTriples } from '@lib/hooks/useQuestTriples'
import { Link, useOutletContext, useParams } from '@remix-run/react'

const STATUS_LINE = {
  proposed: 'Proposal: not scheduled yet. Support it below.',
  upcoming: 'Scheduled: entries open when the quest starts.',
  ongoing: 'Live: entries are open.',
  past: 'Ended: entries and voting are closed.',
} as const

type QuestContext = {
  userAddress: string
}

export default function Overview() {
  // `id` is the quest atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams()
  const { userAddress } = useOutletContext<QuestContext>()
  const [isExpanded, setIsExpanded] = useState(false)

  const { atom, ipfs } = useQuestAtom(id)
  // re-evaluated when the countdown ends, so the page flips to "live"
  const [, setTick] = useState(0)
  const { status, start, end, timeZone } = questSchedule(atom?.as_subject_triples)
  const { triplesData, loading, error } = useQuestTriples({
    questId: id || '',
    userAddress,
  })

  if (!id) {
    return <div className="p-4">Missing quest id</div>
  }

  if (loading) {
    return <div className="p-4">Loading entries…</div>
  }

  if (error) {
    return (
      <div className="p-4 text-ib-red">
        Entries couldn’t be loaded: {String(error)}
      </div>
    )
  }

  // Take only first 3 triples
  const previewTriplesData = triplesData
    ? {
        ...triplesData,
        triples: triplesData.triples.slice(0, 3),
      }
    : undefined

  return (
    <div className="w-full space-y-8">
      {/* Quest Preview */}
      <section className="w-full rounded-2xl border border-white/10 bg-ib-card p-4 text-white shadow sm:p-6">
        <Suspense
          fallback={
            <div className="space-y-6">
              <div className="flex justify-between items-center">
                <div className="space-y-4">
                  <Skeleton className="h-10 w-[600px]" />
                  <Skeleton className="h-6 w-[400px]" />
                  <Skeleton className="h-6 w-[300px]" />
                </div>
                <Skeleton className="h-12 w-40" />
              </div>
              <div className="flex justify-end">
                <Skeleton className="h-10 w-32" />
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            <SimpleQuestInfo
              questId={id}
              isExpanded={isExpanded}
              onToggle={() => setIsExpanded(!isExpanded)}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-white/55">
                {STATUS_LINE[status]}
                {status === 'ongoing' && timeZone === 'UTC' && start && end && (
                  <> <QuestPhaseNote start={start} end={end} /></>
                )}
              </p>
              <div className="flex items-center gap-5">
                {ipfs?.url && (
                  <a
                    href={ipfs.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-white/80 hover:text-white"
                  >
                    Read the brief ↗
                  </a>
                )}
                <Link to="../details" relative="path" className="text-ib-brand hover:text-ib-brand/80">
                  Full details →
                </Link>
              </div>
            </div>
          </div>
        </Suspense>
      </section>

      {/* an ended quest: its results, right under the quest itself */}
      {status === 'past' && end && (
        <QuestRecap questId={id} start={start ?? null} end={end} timeZone={timeZone} reward={questReward(atom?.as_subject_triples)} />
      )}

      {status === 'upcoming' && start && (
        <section className="relative isolate overflow-hidden rounded-2xl border border-ib-brand/25 bg-ib-card p-4 shadow sm:p-6">
          <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 -z-10 h-72 w-72 rounded-full bg-ib-brand/15 blur-3xl" />
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 className="text-xl font-semibold text-white">Entries open in</h2>
            <p className="text-sm text-white/55">
              {start.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
              {', '}
              {start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
          <div className="mt-5">
            <Countdown target={start} onDone={() => setTick((t) => t + 1)} />
          </div>
          <p className="mt-4 text-sm text-ib-text">
            Read the brief now and get ready: you can submit your entry as soon as the quest starts.
          </p>
        </section>
      )}

      {status === 'proposed' && (
        <section className="rounded-2xl border border-ib-brand/25 bg-ib-card p-4 shadow sm:p-6">
          <ProposalSupport questId={id} userAddress={userAddress} />
        </section>
      )}

      {status === 'ongoing' && atom && (
        <section className="rounded-2xl border border-ib-brand/25 bg-ib-card p-4 shadow sm:p-6">
          <SubmitEntry questId={id} questName={atom.label || ipfs?.name || 'this quest'} />
        </section>
      )}

      {/* Vote Preview (a proposal has no entries yet; an ended quest shows its results above) */}
      {status !== 'proposed' && status !== 'past' && (
      <section className="rounded-2xl border border-white/10 bg-ib-card p-4 text-white shadow sm:p-6">
        <Suspense
          fallback={
            <div className="space-y-8">
              <div className="flex justify-between items-center mb-8">
                <div className="flex items-center gap-6">
                  <Skeleton className="h-16 w-64" />
                  <Skeleton className="h-16 w-48" />
                </div>
                <Skeleton className="h-16 w-48" />
              </div>

              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-white/5 p-8 rounded-lg space-y-8">
                  <div className="flex justify-between items-center">
                    <div className="space-y-6 flex-1 mr-8">
                      <Skeleton className="h-12 w-full max-w-4xl" />
                      <div className="flex gap-6">
                        <Skeleton className="h-8 w-48" />
                        <Skeleton className="h-8 w-48" />
                        <Skeleton className="h-8 w-48" />
                      </div>
                    </div>
                    <div className="flex gap-6">
                      <Skeleton className="h-16 w-48" />
                      <Skeleton className="h-16 w-48" />
                    </div>
                  </div>
                  <Skeleton className="h-12 w-full" />
                </div>
              ))}
            </div>
          }
        >
          <div className="overview-preview [&_.drag-handle]:hidden [&_.pl-8]:!pl-0 [&_.sticky]:hidden [&_select]:hidden [&_.mr-4:has(>span)]:hidden [&>div]:!min-h-0 [&>div]:h-auto [&_.relative]:!min-h-0 [&_.max-w-4xl]:!min-h-0 [&_.flex-1]:!h-auto">
            <h2 className="text-xl font-bold mb-6">Top entries</h2>
            {previewTriplesData?.triples.length ? (
              <StakeDistribution
                triplesData={previewTriplesData}
                userAddress={userAddress}
              />
            ) : (
              <div className="text-white/50 text-center py-8">
                No entries for this quest yet.
              </div>
            )}
            <div className="mt-6 flex justify-center">
              <Link
                to={`/app/quest/${id}/vote`}
                className="px-8 py-2 bg-white/5 text-white rounded-full hover:bg-white/10"
              >
                See all entries
              </Link>
            </div>
          </div>
        </Suspense>
      </section>
      )}

      {/* a running or ended quest: its participation. An ended quest shows no log here, it stays in the Activity tab */}
      {(status === 'past' || status === 'ongoing') && start && end && <QuestParticipation questId={id} start={start} end={end} timeZone={timeZone} />}

      {/* Activity Log Preview */}
      {status !== 'past' && (
      <section className="rounded-2xl border border-white/10 bg-ib-card shadow text-white">
        <div className="p-4 sm:p-6">
          <Suspense
            fallback={
              <div className="space-y-6">
                <Skeleton className="h-10 w-48 mb-8" />
                <div className="space-y-6">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="flex items-start gap-4">
                      <Skeleton className="h-12 w-12 rounded-full" />
                      <div className="flex-1 space-y-3">
                        <Skeleton className="h-6 w-full" />
                        <Skeleton className="h-4 w-3/4" />
                      </div>
                      <Skeleton className="h-6 w-24" />
                    </div>
                  ))}
                </div>
              </div>
            }
          >
            <ActivityFeed
              questId={id}
              compact
              limit={5}
              title="Activity Log"
            />
            <div className="mt-3 text-right">
              <Link
                to="../activity"
                relative="path"
                className="text-sm text-ib-brand hover:text-ib-brand/80"
              >
                See full activity log →
              </Link>
            </div>
          </Suspense>
        </div>
      </section>
      )}

    </div>
  )
}
