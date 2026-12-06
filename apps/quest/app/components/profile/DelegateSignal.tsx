import type { DelegateSignal as Signal } from '@lib/delegation/delegate-signal'

/** What the signal line shows for one delegate: still reading, unreadable, or its votes. */
export type SignalView = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; signal: Signal | undefined }

/**
 * The signal on a delegate (ADR 0021, spec/plan/profile.md "Decided" 2): one
 * line, "Last 5 quests: backed an entry on 4, top 3 on 3 of them", that opens
 * to its vote on each quest (entry and share of its stake). It reads the
 * delegate's personal positions, not the voices it carries.
 */
export function DelegateSignal({ view }: { view: SignalView }) {
  if (view.kind === 'loading') return <p className="text-xs text-white/45">Reading its votes on the last quests…</p>
  if (view.kind === 'error') {
    return (
      <p role="alert" className="text-xs text-ib-red">
        Its past votes couldn’t be read: {view.message}
      </p>
    )
  }
  const signal = view.signal
  if (!signal || signal.votes.length === 0) {
    return <p className="text-xs text-white/45">No quest has ended yet, so there are no past votes to show.</p>
  }
  return (
    <details className="group text-xs text-white/60">
      <summary className="inline-flex cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden gap-2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
        <span aria-hidden className="text-white/40 transition-transform group-open:rotate-90">
          ›
        </span>
        <span>
          Last {signal.votes.length} {signal.votes.length === 1 ? 'quest' : 'quests'}: backed an entry on{' '}
          <span className="font-mono tabular-nums text-white/80">{signal.voted}</span>
          {signal.voted > 0 && (
            <>
              , in the top 3 on <span className="font-mono tabular-nums text-ib-brand">{signal.top3}</span> of them
            </>
          )}
        </span>
      </summary>
      <ul className="mt-2 space-y-1 pl-5">
        {signal.votes.map((v) => (
          <li key={v.questId} className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-white/55">{v.title}</span>
            {v.choice ? (
              <>
                <span className="text-white/80">{v.choice.label}</span>
                <span className="font-mono tabular-nums text-white/80">{v.percent} %</span>
                {v.top3 && <span className="rounded-full border border-ib-brand/30 bg-ib-brand/10 px-2 py-0.5 text-xs text-ib-brand">Top 3</span>}
              </>
            ) : (
              <span className="text-white/45">Did not vote</span>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}
