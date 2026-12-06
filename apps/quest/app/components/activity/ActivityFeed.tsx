import { useEffect, useState } from 'react'

import { Skeleton } from '@0xintuition/buildproof_ui'

import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from '@consts/general'
import {
  useActivityFeed,
  type ActivityEvent,
  type FeedStatus,
} from '@lib/hooks/useActivityFeed'
import { delegatedTxHashes } from '@lib/delegation/delegated-votes'
import { useRedeemers } from '@lib/hooks/useRedeemers'
import { Link } from '@remix-run/react'
import { formatUnits } from 'viem'

const shortHex = (v: string) => `${v.slice(0, 6)}…${v.slice(-4)}`
const accountName = (a: ActivityEvent['account']) =>
  a.label && !a.label.startsWith('0x') ? a.label : shortHex(a.id)
const formatAmount = (wei: bigint) => {
  const n = Number(formatUnits(wei, 18))
  return `${n < 0.0001 ? n.toExponential(1) : n.toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`
}

/** Re-renders every `ms` so relative times stay current. */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

const rtf =
  typeof Intl !== 'undefined'
    ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
    : null
function ago(at: Date, now: number) {
  const s = Math.round((at.getTime() - now) / 1000)
  const abs = Math.abs(s)
  if (!rtf) return at.toISOString()
  if (abs < 45) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), 'hour')
  if (abs < 30 * 86_400) return rtf.format(Math.round(s / 86_400), 'day')
  return at.toLocaleDateString()
}

const KIND_STYLE: Record<string, { dot: string; icon: string }> = {
  submitted: { dot: 'bg-white/10 text-white', icon: '＋' },
  'voted-for': { dot: 'bg-ib-brand/15 text-ib-brand', icon: '↑' },
  'voted-against': { dot: 'bg-ib-orange/15 text-ib-orange', icon: '↓' },
  withdrew: { dot: 'bg-white/5 text-white/60', icon: '−' },
  'flipped-for': { dot: 'bg-ib-brand/15 text-ib-brand', icon: '⇅' },
  'flipped-against': { dot: 'bg-ib-orange/15 text-ib-orange', icon: '⇅' },
}

function StatusBadge({ status }: { status: FeedStatus }) {
  const map: Record<FeedStatus, [string, string]> = {
    connecting: ['Connecting…', 'bg-white/40'],
    live: ['Live', 'bg-ib-brand motion-safe:animate-pulse'],
    polling: ['Updating every 10s', 'bg-ib-teal'],
    error: ['Offline', 'bg-red-400'],
  }
  const [label, dot] = map[status]
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-white/60">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  )
}

function ActivityRow({
  event,
  now,
  showQuest,
  fresh,
  castBy,
}: {
  event: ActivityEvent
  now: number
  showQuest: boolean
  fresh: boolean
  /** the delegate who cast this vote for its owner, if one did (ADR 0020) */
  castBy?: string
}) {
  const styleKey =
    event.kind === 'voted' || event.kind === 'flipped'
      ? `${event.kind}-${event.side}`
      : event.kind
  const st = KIND_STYLE[styleKey]
  const sideLabel = (side?: 'for' | 'against') => (
    <span
      className={
        side === 'against' ? 'font-medium text-ib-orange' : 'font-medium text-ib-brand'
      }
    >
      {side === 'against' ? 'AGAINST' : 'FOR'}
    </span>
  )
  const sideText = sideLabel(event.side)
  const submission = (
    <span className="font-medium text-white">{event.submission.label}</span>
  )

  return (
    <li
      className={`flex items-start gap-3 rounded-lg px-3 py-3 transition-colors duration-1000 ${
        fresh ? 'bg-ib-brand/10' : ''
      }`}
    >
      <span
        aria-hidden
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm ${st.dot}`}
      >
        {st.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug text-white/75">
          <a
            href={`${BLOCK_EXPLORER_URL}/address/${event.account.id}`}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-white/90 hover:text-white"
          >
            {accountName(event.account)}
          </a>{' '}
          {event.kind === 'submitted' && <>submitted {submission}</>}
          {event.kind === 'voted' && (
            <>
              voted {sideText} {submission}
            </>
          )}
          {event.kind === 'flipped' && (
            <>
              flipped their vote on {submission}: {sideLabel(event.fromSide)}{' '}
              <span aria-hidden className="text-white/40">→</span>
              <span className="sr-only">to</span> {sideText}
            </>
          )}
          {event.kind === 'withdrew' && (
            <>
              withdrew their {sideText} vote on {submission}
            </>
          )}
          {showQuest && (
            <>
              {' '}
              in{' '}
              <Link
                to={`/app/quest/${event.quest.id}/overview`}
                className="text-white/90 underline decoration-white/20 underline-offset-2 hover:decoration-white/60"
              >
                {event.quest.label}
              </Link>
            </>
          )}
        </p>
        <p className="mt-0.5 text-xs text-white/45">
          {castBy && (
            <span>
              cast by{' '}
              <a
                href={`${BLOCK_EXPLORER_URL}/address/${castBy}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-white/70 hover:text-white"
              >
                {shortHex(castBy)}
              </a>{' '}
              ·{' '}
            </span>
          )}
          {event.amount > 0n && (
            <span className="font-mono tabular-nums">
              {event.kind === 'submitted' ? 'initial stake ' : ''}
              {formatAmount(event.amount)} ·{' '}
            </span>
          )}
          <a
            href={`${BLOCK_EXPLORER_URL}/tx/${event.txHash}`}
            target="_blank"
            rel="noreferrer"
            className="hover:text-white/70"
            title={event.at.toLocaleString()}
          >
            {ago(event.at, now)} ↗
          </a>
        </p>
      </div>
    </li>
  )
}

/**
 * Live activity feed (submissions, votes, withdrawals).
 * - `questId`: only that quest; omit for every quest
 * - `account`: only that wallet's activity; a vote a delegate cast for a
 *   wallet reads as the wallet's own, marked "cast by <delegate>" (ADR 0020)
 * - `compact`: short recap (no header, fewer rows) for cards
 */
export function ActivityFeed({
  questId,
  account,
  limit = 50,
  compact = false,
  title = 'Activity',
}: {
  questId?: string
  account?: string
  limit?: number
  compact?: boolean
  title?: string
}) {
  const { events, loading, status, freshIds } = useActivityFeed({
    questId,
    account,
    limit,
  })
  const now = useNow()
  const castBy = useRedeemers(delegatedTxHashes(events))

  return (
    <section aria-label={title} className="text-white">
      <div className="mb-3 flex items-center justify-between gap-3">
        {compact ? (
          <h2 className="text-xl font-bold">{title}</h2>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        )}
        <StatusBadge status={status} />
      </div>

      {loading ? (
        <ul className="space-y-3">
          {Array.from({ length: compact ? 3 : 6 }).map((_, i) => (
            <li key={i} className="flex items-center gap-3 px-3 py-2">
              <Skeleton className="h-7 w-7 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      ) : events.length === 0 ? (
        <p className="rounded-lg border border-dashed border-white/10 px-4 py-8 text-center text-sm text-white/55">
          {status === 'error'
            ? 'Activity is unavailable right now. Check your connection and refresh the page.'
            : account
              ? 'No activity yet. Your votes, and the ones your delegates cast for you, will appear here.'
              : questId
              ? 'No activity yet. Submissions and votes on this quest will appear here as they happen.'
              : 'No activity yet. Submissions and votes on any quest will appear here as they happen.'}
        </p>
      ) : (
        <ol className="-mx-3 divide-y divide-white/5" aria-live="polite">
          {events.map((e) => (
            <ActivityRow
              key={e.id}
              event={e}
              now={now}
              showQuest={!questId}
              fresh={freshIds.has(e.id)}
              castBy={castBy[e.txHash.toLowerCase()]}
            />
          ))}
        </ol>
      )}
    </section>
  )
}
