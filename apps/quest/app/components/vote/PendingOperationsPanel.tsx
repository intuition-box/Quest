import { useEffect } from 'react'
import { createPortal } from 'react-dom'

import { BLOCK_EXPLORER_URL } from '@consts/general'

/** How long the finished state stays visible before the modal closes itself. */
const AUTO_CLOSE_MS = 1500

export type OpStatus =
  | 'queued' // waiting for an earlier step
  | 'signing' // preparing + waiting for the wallet signature
  | 'confirming' // broadcast, waiting for the block
  | 'done'
  | 'failed'
  | 'skipped' // not run because an earlier step failed

export interface OpLine {
  label: string
  text: string
  kind: 'withdraw' | 'flip' | 'add'
}

export interface OpStep {
  /** `vote`: the whole split in one transaction, through the voting account */
  key: 'withdraw' | 'deposit' | 'vote'
  title: string
  lines: OpLine[]
  status: OpStatus
  hash?: string
  error?: string
}

export interface OpRun {
  steps: OpStep[]
  status: 'running' | 'done' | 'failed'
}

const STATUS_TEXT: Record<OpStatus, string> = {
  queued: 'Waiting',
  signing: 'Confirm in your wallet…',
  confirming: 'Confirming on-chain…',
  done: 'Confirmed',
  failed: 'Failed',
  skipped: 'Not sent',
}

const StatusIcon = ({ status }: { status: OpStatus }) => {
  if (status === 'signing' || status === 'confirming') {
    return (
      <span
        aria-hidden
        className="inline-block h-4 w-4 rounded-full border-2 border-white/20 border-t-white animate-spin"
      />
    )
  }
  const glyph: Record<string, [string, string]> = {
    queued: ['○', 'text-white/40'],
    done: ['✓', 'text-ib-brand'],
    failed: ['✕', 'text-red-400'],
    skipped: ['–', 'text-white/40'],
  }
  const [g, cls] = glyph[status]
  return (
    <span aria-hidden className={`inline-flex h-4 w-4 items-center justify-center text-sm ${cls}`}>
      {g}
    </span>
  )
}

const lineColor = (kind: OpLine['kind']) =>
  kind === 'add' ? 'text-white/70' : 'text-amber-400/90'

/**
 * Live view of the vote update: one block per transaction, with its claims.
 * Rendered as a modal in a portal on <body> so nothing on the page (sticky
 * footer, claim rows with their own stacking) can paint over it. Closes itself
 * once every transaction is confirmed; stays open on failure.
 */
export function PendingOperationsPanel({
  run,
  onClose,
}: {
  run: OpRun
  onClose: () => void
}) {
  useEffect(() => {
    if (run.status !== 'done') return
    const t = setTimeout(onClose, AUTO_CLOSE_MS)
    return () => clearTimeout(t)
  }, [run.status, onClose])

  if (typeof document === 'undefined') return null

  const headline =
    run.status === 'running'
      ? 'Updating your votes…'
      : run.status === 'done'
        ? 'Votes updated'
        : 'Vote update stopped'

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 p-4"
      onClick={run.status !== 'running' ? onClose : undefined}
    >
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      aria-label="Vote update progress"
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-xl rounded-xl border border-white/10 bg-ib-card p-5 shadow-2xl"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="font-medium text-white">{headline}</div>
        {run.status !== 'running' && (
          <button
            onClick={onClose}
            className="text-sm text-white/50 hover:text-gray-200"
          >
            Close
          </button>
        )}
      </div>

      <ol className="space-y-3">
        {run.steps.map((step, i) => (
          <li
            key={step.key}
            className={`rounded-lg border p-3 ${
              step.status === 'signing' || step.status === 'confirming'
                ? 'border-white/30'
                : 'border-white/10'
            }`}
          >
            <div className="flex items-center gap-2">
              <StatusIcon status={step.status} />
              <span className="text-white/90">
                {i + 1}. {step.title}
              </span>
              <span
                className={`ml-auto text-xs ${
                  step.status === 'failed' ? 'text-red-400' : 'text-white/50'
                }`}
              >
                {STATUS_TEXT[step.status]}
              </span>
            </div>

            <ul className="mt-2 ml-6 space-y-1">
              {step.lines.map((line) => (
                <li key={line.label + line.text} className="text-sm">
                  <span className="text-white/80">{line.label}</span>
                  <span className={`ml-2 ${lineColor(line.kind)}`}>{line.text}</span>
                </li>
              ))}
            </ul>

            {step.hash && (
              <a
                href={`${BLOCK_EXPLORER_URL}/tx/${step.hash}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 ml-6 inline-block text-xs text-white/50 underline hover:text-gray-200"
              >
                tx {step.hash.slice(0, 10)}…{step.hash.slice(-6)} ↗
              </a>
            )}
            {step.error && (
              <div className="mt-2 ml-6 text-xs text-red-400 break-words">{step.error}</div>
            )}
          </li>
        ))}
      </ol>
    </div>
    </div>,
    document.body,
  )
}
