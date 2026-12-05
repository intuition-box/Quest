import { ActivityFeed } from '@components/activity/ActivityFeed'
import { Suspense, useState } from 'react'

import { Skeleton } from '@0xintuition/buildproof_ui'

import { SimpleQuestInfo } from '@components/quest/SimpleQuestInfo'
import { SubmitEntry } from '@components/quest/SubmitEntry'
import { questSchedule, useQuestAtom } from '@lib/hooks/useQuests'
import { StakeDistribution } from '@components/vote/StakeDistribution'
import { useQuestTriples } from '@lib/hooks/useQuestTriples'
import { Link, useOutletContext, useParams } from '@remix-run/react'

const STATUS_LINE = {
  proposed: 'Proposal: not scheduled yet. Vote for it on the proposals page.',
  upcoming: 'Scheduled: entries open when the quest starts.',
  ongoing: 'Live: entries are open.',
  past: 'Ended: entries are closed.',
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
  const { status } = questSchedule(atom?.as_subject_triples)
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

      {status === 'ongoing' && atom && (
        <section className="rounded-2xl border border-ib-brand/25 bg-ib-card p-4 shadow sm:p-6">
          <SubmitEntry questId={id} questName={atom.label || ipfs?.name || 'this quest'} />
        </section>
      )}

      {/* Vote Preview */}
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
          <div className="overview-preview [&_.sticky]:hidden [&_select]:hidden [&_.mr-4:has(>span)]:hidden [&>div]:!min-h-0 [&>div]:h-auto [&_.relative]:!min-h-0 [&_.max-w-4xl]:!min-h-0 [&_.flex-1]:!h-auto">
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

      {/* Activity Log Preview */}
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

    </div>
  )
}
