import { useEffect, useId, useMemo, useState } from 'react'

import { Skeleton } from '@0xintuition/buildproof_ui'

import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from '@consts/general'
import {
  useActivityFeed,
  type ActivityEvent,
  type FeedStatus,
} from '@lib/hooks/useActivityFeed'
import { delegatedTxHashes } from '@lib/delegation/delegated-votes'
import {
  filterHistory,
  groupHistory,
  type HistoryCast,
  type HistoryFilter,
} from '@lib/delegation/history-casts'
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

const sideLabel = (side?: 'for' | 'against') => (
  <span
    className={
      side === 'against' ? 'font-medium text-ib-orange' : 'font-medium text-ib-brand'
    }
  >
    {side === 'against' ? 'AGAINST' : 'FOR'}
  </span>
)

const EMPTY =
  'rounded-lg border border-dashed border-white/10 px-4 py-8 text-center text-sm text-white/55'

const ACCOUNT_LINK = 'font-mono text-white/90 hover:text-white'

function AccountLink({ account }: { account: ActivityEvent['account'] }) {
  return (
    <a
      href={`${BLOCK_EXPLORER_URL}/address/${account.id}`}
      target="_blank"
      rel="noreferrer"
      className={ACCOUNT_LINK}
    >
      {accountName(account)}
    </a>
  )
}

/**
 * One delegated cast of the History (ADR 0024): every vote of one
 * transaction as one block, the detail per owner and entry behind a
 * disclosure.
 */
function CastRow({
  cast,
  now,
  fresh,
}: {
  cast: HistoryCast<ActivityEvent>
  now: number
  fresh: boolean
}) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const voices = cast.owners.length
  const severalQuests = cast.quests.length > 1

  return (
    <li
      className={`flex items-start gap-3 rounded-lg px-3 py-3 transition-colors duration-1000 ${
        fresh ? 'bg-ib-brand/10' : ''
      }`}
    >
      <span
        aria-hidden
        className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ib-brand/15 text-sm text-ib-brand"
      >
        ↕
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug text-white/75">
          {cast.delegate ? (
            <a
              href={`${BLOCK_EXPLORER_URL}/address/${cast.delegate}`}
              target="_blank"
              rel="noreferrer"
              className={ACCOUNT_LINK}
            >
              {shortHex(cast.delegate)}
            </a>
          ) : (
            'A delegate'
          )}{' '}
          cast {voices} {voices === 1 ? 'voice' : 'voices'} in{' '}
          {severalQuests ? (
            `${cast.quests.length} quests`
          ) : (
            <Link
              to={`/app/quest/${cast.quests[0].id}/overview`}
              className="text-white/90 underline decoration-white/20 underline-offset-2 hover:decoration-white/60"
            >
              {cast.quests[0].label}
            </Link>
          )}
        </p>
        <p className="mt-0.5 text-xs text-white/45">
          for{' '}
          {cast.owners.map((owner, i) => (
            <span key={owner.id}>
              {i > 0 && ', '}
              <a
                href={`${BLOCK_EXPLORER_URL}/address/${owner.id}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-white/70 hover:text-white"
              >
                {accountName(owner)}
              </a>
            </span>
          ))}{' '}
          ·{' '}
          <span className="font-mono tabular-nums">{formatAmount(cast.total)}</span> ·{' '}
          <a
            href={`${BLOCK_EXPLORER_URL}/tx/${cast.txHash}`}
            target="_blank"
            rel="noreferrer"
            className="hover:text-white/70"
            title={cast.at.toLocaleString()}
          >
            {ago(cast.at, now)} ↗
          </a>
        </p>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((o) => !o)}
          className="mt-2 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          {cast.votes.length} {cast.votes.length === 1 ? 'vote' : 'votes'}
          <span aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`}>
            ▾
          </span>
        </button>
        <ul
          id={detailId}
          hidden={!open}
          className="mt-2 space-y-1 border-l border-white/10 pl-3 text-xs text-white/65"
        >
          {cast.votes.map((v) => (
            <li key={v.id}>
              <AccountLink account={v.account} /> {sideLabel(v.side)}{' '}
              <span className="font-medium text-white">{v.submission.label}</span>
              {severalQuests && <> in {v.quest.label}</>}{' '}
              <span className="font-mono tabular-nums text-white/55">
                {formatAmount(v.amount)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </li>
  )
}

/** The History's chips (ADR 0024), each with the empty state of its filter. */
const HISTORY_FILTERS: Array<{ value: HistoryFilter; label: string; empty: string }> = [
  {
    value: 'all',
    label: 'All',
    empty:
      'No activity yet. Your votes, the votes you cast for others and the ones cast for you will appear here.',
  },
  {
    value: 'mine',
    label: 'My votes',
    empty: 'No votes of your own yet. Your votes, withdrawals and submissions show here.',
  },
  {
    value: 'for-others',
    label: 'Cast for others',
    empty: 'No votes cast for others yet. Votes you cast with a delegation show here.',
  },
  {
    value: 'for-me',
    label: 'Cast for me',
    empty:
      'No votes cast for you yet. Votes your delegates cast with your voting account show here.',
  },
]

/** The home page's quest filter, as toggle buttons: a click filters the History. */
function HistoryChips({
  value,
  onChange,
}: {
  value: HistoryFilter
  onChange: (f: HistoryFilter) => void
}) {
  return (
    <div
      role="group"
      aria-label="Filter the History"
      className="mb-3 flex w-fit max-w-full overflow-x-auto rounded-full border border-white/10 bg-ib-card p-1"
    >
      {HISTORY_FILTERS.map((f) => (
        <button
          key={f.value}
          type="button"
          aria-pressed={value === f.value}
          onClick={() => onChange(f.value)}
          className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 sm:px-3.5 sm:text-sm ${
            value === f.value ? 'bg-white/10 text-white' : 'text-white/55 hover:text-white'
          }`}
        >
          {f.label}
        </button>
      ))}
    </div>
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
 * - `account`: only that wallet's activity, its History: the delegated
 *   votes of one transaction show as one cast block (ADR 0020, 0024), and
 *   chips filter the list by role (All, My votes, Cast for others, Cast for me)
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
  const { events, loading, status, freshIds, redeemedTxs } = useActivityFeed({
    questId,
    account,
    limit,
  })
  const now = useNow()
  const castBy = useRedeemers(delegatedTxHashes(events))
  const [filter, setFilter] = useState<HistoryFilter>('all')
  // the History only: one block per delegated cast, filtered by role (ADR 0024)
  const history = useMemo(
    () =>
      account
        ? filterHistory(
            groupHistory(events, { castBy, wallet: account, redeemedTxs }),
            filter,
            account,
          )
        : null,
    [account, events, castBy, redeemedTxs, filter],
  )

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
      ) : events.length === 0 && (status === 'error' || !history) ? (
        <p className={EMPTY}>
          {status === 'error'
            ? 'Activity is unavailable right now. Check your connection and refresh the page.'
            : questId
              ? 'No activity yet. Submissions and votes on this quest will appear here as they happen.'
              : 'No activity yet. Submissions and votes on any quest will appear here as they happen.'}
        </p>
      ) : history ? (
        <>
          <HistoryChips value={filter} onChange={setFilter} />
          {history.length === 0 ? (
            <p className={EMPTY}>
              {HISTORY_FILTERS.find((f) => f.value === filter)?.empty}
            </p>
          ) : (
            <ol
              aria-label={`${title} events`}
              className="-mx-3 divide-y divide-white/5"
              aria-live="polite"
            >
              {history.map((item) =>
                item.kind === 'cast' ? (
                  <CastRow
                    key={item.id}
                    cast={item}
                    now={now}
                    fresh={item.votes.some((v) => freshIds.has(v.id))}
                  />
                ) : (
                  <ActivityRow
                    key={item.event.id}
                    event={item.event}
                    now={now}
                    showQuest
                    fresh={freshIds.has(item.event.id)}
                  />
                ),
              )}
            </ol>
          )}
        </>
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
