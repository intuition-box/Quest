import { useEffect, useRef, useState, type FormEvent } from 'react'

import { Checkbox } from '@0xintuition/buildproof_ui'

import { DEFAULT_FLOAT, fmtTrust, parseAmount } from '@components/profile/AmountForm'
import { shortAddress } from '@components/quest/AccountPicker'
import { Field, inputCls, SubmitButton, TxError, useTxAction } from '@components/quest/forms'
import { CURRENCY_SYMBOL } from '@consts/general'
import type { ResignCandidate, RecoveryStep, useManagerSecurity } from '@lib/hooks/useManagerSecurity'
import { maxUint256, type Address, type Hex } from 'viem'

type SecurityHook = ReturnType<typeof useManagerSecurity>

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

const pillCls =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50'

/** What a screen reader hears of a recovery step's state. */
const STEP_STATUS = { done: 'done', start: 'in progress', waiting: 'to do' } as const

/** Whether the security read calls for a recovery of this browser's key (ADRs 0051, 0054). */
export const needsRecovery = (security: SecurityHook) => {
  const kind = security.data?.recovery.kind
  return kind === 'no-key' || kind === 'key-not-signer' || kind === 'pending-key-signer'
}

/** "Revoke everything" (ADR 0039): says what stops before the one wallet popup. */
function RevokeEverything({ security, onRevoked }: { security: SecurityHook; onRevoked: () => void }) {
  const { state, run } = useTxAction()
  const [asking, setAsking] = useState(false)
  const confirm = useRef<HTMLButtonElement>(null)
  // the button clicked is gone: focus moves to the confirmation that replaced it
  useEffect(() => {
    if (asking) confirm.current?.focus()
  }, [asking])
  return (
    <div className="mt-4 space-y-2">
      <p className="max-w-[62ch] text-sm text-white/70">
        Revoke everything: every delegation you gave and the voices entrusted to you stop. One wallet popup.
      </p>
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            ref={confirm}
            type="button"
            className="inline-flex items-center rounded-full border border-ib-red/60 bg-ib-red/10 px-3 py-1 text-xs font-medium text-ib-red transition-colors hover:bg-ib-red/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-red/50 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={state.kind === 'busy'}
            onClick={() =>
              run(async () => {
                await security.revokeEverything()
                onRevoked()
              })
            }
          >
            {state.kind === 'busy' ? 'Confirm in your wallet…' : 'Yes, revoke everything'}
          </button>
          <button type="button" className={pillCls} disabled={state.kind === 'busy'} onClick={() => setAsking(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className={pillCls} onClick={() => setAsking(true)}>
          Revoke everything
        </button>
      )}
      {state.kind === 'error' && <TxError message={state.message} />}
    </div>
  )
}

const STEP_TITLE: Record<RecoveryStep, string> = {
  float: 'Send the new key its gas · wallet popup',
  replace: 'Add the new key, remove the ones you picked · wallet popup',
  resign: 'Re-sign the delegations you ticked · this browser’s key, no popup',
}

/**
 * The recovery (ADRs 0051, 0055, 0057): the keys to remove, the new key's gas,
 * and what the lost key signed, each with its delegate and date; only the
 * ticked ones are re-signed. Recent ones start unticked: a stolen key may have
 * signed them.
 */
function Recovery({ security }: { security: SecurityHook }) {
  const recovery = security.data?.recovery
  const pending = recovery?.kind === 'pending-key-signer'
  const { state, run, authenticated } = useTxAction()
  const [candidates, setCandidates] = useState<ResignCandidate[] | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [ticked, setTicked] = useState<Set<Hex>>(new Set())
  const [remove, setRemove] = useState<Set<Address>>(new Set())
  const [float, setFloat] = useState(DEFAULT_FLOAT)
  const [progress, setProgress] = useState<Partial<Record<RecoveryStep, 'start' | 'done'>>>({})
  const { resignCandidates } = security

  useEffect(() => {
    let live = true
    resignCandidates()
      .then((list) => {
        if (!live) return
        setCandidates(list)
        setTicked(new Set(list.filter((c) => !c.recent).map((c) => c.hash)))
      })
      .catch((error: unknown) => live && setReadError(error instanceof Error ? error.message : String(error)))
    return () => {
      live = false
    }
  }, [resignCandidates])

  const floatParsed = pending ? { wei: 0n, problem: '' } : parseAmount(float)

  const toggle = <T,>(set: Set<T>, value: T) => {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    return next
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (floatParsed.problem || candidates === null) return
    setProgress({})
    run(() =>
      security.recover({ remove: [...remove], float: floatParsed.wei, resign: [...ticked] }, candidates, (step, phase) =>
        setProgress((prev) => ({ ...prev, [step]: phase })),
      ),
    )
  }

  const otherKeys = security.data?.keys.filter((k) => !k.thisDevice) ?? []
  const steps: RecoveryStep[] = pending ? ['resign'] : ['float', 'replace', 'resign']

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-4 rounded-xl border border-amber-400/30 p-4">
      <p role="alert" className="text-sm text-amber-400">
        {recovery?.kind === 'pending-key-signer'
          ? 'A recovery stopped after your new key was added. Finish it to vote and delegate from this browser.'
          : recovery?.kind === 'key-not-signer'
            ? 'This browser’s key was removed from your delegation manager. Add a new key to vote and delegate from here.'
            : 'This browser holds no key for your delegation manager. Add a new key to vote and delegate from here.'}
      </p>

      {!pending && otherKeys.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-white">Keys to remove</legend>
          <p className="text-xs text-white/50">Remove a key you lost or no longer trust: what it signed stops counting.</p>
          {otherKeys.map((k) => (
            <div key={k.address} className="flex items-start gap-2 text-sm text-white/80">
              <Checkbox id={`remove-${k.address}`} className="mt-0.5" checked={remove.has(k.address)} onCheckedChange={() => setRemove((s) => toggle(s, k.address))} />
              <label htmlFor={`remove-${k.address}`}>
                <span className="font-mono" title={k.address}>
                  {shortAddress(k.address)}
                </span>
                {k.addedAt !== null && <span className="text-xs text-white/50"> · added at block <span className="font-mono">{k.addedAt.toString()}</span></span>}
              </label>
            </div>
          ))}
        </fieldset>
      )}

      {!pending && (
        <div className="w-44">
          <Field id="recovery-float" label={`New key gas (${CURRENCY_SYMBOL})`} hint="Pays the new key for the transactions it sends.">
            <input
              id="recovery-float"
              inputMode="decimal"
              className={`${inputCls} font-mono`}
              value={float}
              onChange={(e) => setFloat(e.target.value)}
              aria-invalid={!!floatParsed.problem}
              aria-describedby={floatParsed.problem ? 'recovery-float-hint' : undefined}
            />
          </Field>
          {floatParsed.problem && (
            <p id="recovery-float-hint" className="mt-1 text-xs text-white/50">
              {floatParsed.problem}
            </p>
          )}
        </div>
      )}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-white">Delegations to re-sign</legend>
        <p className="text-xs text-white/50">The new key signs again only the ones you tick; the others stay void.</p>
        {readError ? (
          <TxError message={`Your published delegations couldn’t be read: ${readError}`} />
        ) : candidates === null ? (
          <p className="text-sm text-white/50">Reading your published delegations…</p>
        ) : candidates.length === 0 ? (
          <p className="text-sm text-white/50">No published delegation from this delegation manager: nothing to re-sign.</p>
        ) : (
          candidates.map((c) => (
            <div key={c.hash} className="flex items-start gap-2 text-sm text-white/80">
              <Checkbox id={`resign-${c.hash}`} className="mt-0.5" checked={ticked.has(c.hash)} onCheckedChange={() => setTicked((s) => toggle(s, c.hash))} />
              <label htmlFor={`resign-${c.hash}`}>
                {c.kind === 'relay' ? 'Relay' : 'Delegation'} to{' '}
                <span className="font-mono" title={c.delegate}>
                  {shortAddress(c.delegate)}
                </span>{' '}
                · {c.quest ? <>quest <span className="font-mono">{shortAddress(c.quest)}</span></> : 'all quests'}
                {c.cap !== null && (
                  <>
                    {' '}
                    · <span className="font-mono">{c.cap === maxUint256 ? 'no cap' : fmtTrust(c.cap)}</span> per quest
                  </>
                )}{' '}
                · {day(c.publishedAt)}
                {c.recent && <span className="block text-xs text-amber-400">Created recently: check it</span>}
              </label>
            </div>
          ))
        )}
      </fieldset>

      {state.kind !== 'idle' && (
        <ol className="space-y-1 text-sm" aria-live="polite">
          {steps.map((s) => (
            <li key={s} className={progress[s] === 'done' ? 'text-ib-brand' : progress[s] === 'start' ? 'text-white' : 'text-white/50'}>
              <span aria-hidden>{progress[s] === 'done' ? '✓ ' : progress[s] === 'start' ? '● ' : '○ '}</span>
              <span className="sr-only">{STEP_STATUS[progress[s] ?? 'waiting']}: </span>
              {STEP_TITLE[s]}
            </li>
          ))}
        </ol>
      )}

      <p className="text-sm text-white/70">
        {pending ? 'No wallet popup.' : 'Two wallet popups: the new key’s gas, then a signature adding it.'}
      </p>
      <SubmitButton busy={state.kind === 'busy'} authenticated={authenticated} disabled={!!floatParsed.problem || candidates === null}>
        {pending ? 'Finish recovery' : 'Recover'}
      </SubmitButton>
      {state.kind === 'error' && <TxError message={state.message} />}
    </form>
  )
}

/**
 * The "Security" section of the voting account card (ADR 0070): the
 * delegation manager's browser keys, the recovery when this browser lost its
 * own, and "Revoke everything".
 */
export function ManagerSecurity({ security }: { security: SecurityHook }) {
  const { data, error } = security
  // the section leaves once nothing is linked: the confirmation outlives it
  const [revoked, setRevoked] = useState(false)
  if (revoked && !data?.revocable) {
    return (
      <p role="status" className="mt-6 border-t border-white/10 pt-4 text-sm text-white/80">
        Revoked: your delegations and the voices entrusted to you no longer count.
      </p>
    )
  }
  if (error) {
    return (
      <p role="alert" className="mt-4 text-sm text-ib-red">
        Your delegation manager couldn’t be read: {error.message.replace(/\.+$/, '')}. Refresh the page to retry.
      </p>
    )
  }
  if (!data || data.recovery.kind === 'not-set-up') return null

  return (
    <section aria-labelledby="security-title" className="mt-6 border-t border-white/10 pt-4">
      <h3 id="security-title" className="text-base font-semibold text-white">
        Security
      </h3>
      {data.keys.length > 0 && (
        <ul className="mt-2 divide-y divide-white/5">
          {data.keys.map((k) => (
            <li key={k.address} className="flex items-baseline justify-between gap-4 py-1.5">
              <span className="text-sm text-white/60">{k.thisDevice ? 'This browser’s key' : 'Another device’s key'}</span>
              <span className="font-mono text-sm text-white/90" title={k.address}>
                {shortAddress(k.address)}
                {k.addedAt !== null && <span className="text-white/50"> · block {k.addedAt.toString()}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {needsRecovery(security) && <Recovery security={security} />}
      {data.revocable && <RevokeEverything security={security} onRevoked={() => setRevoked(true)} />}
    </section>
  )
}
