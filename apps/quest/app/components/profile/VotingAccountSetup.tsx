import { useState, type FormEvent, type ReactNode } from 'react'

import { ManagerSecurity, needsRecovery } from '@components/profile/ManagerSecurity'
import { Field, inputCls, SubmitButton, TxError, useTxAction } from '@components/quest/forms'
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from '@consts/general'
import { LOW_BALANCE_CASTS } from '@lib/delegation/delegate-split'
import { INTUITION } from '@lib/intuition'
import type { SetupActor, SetupProgressEvent, SetupSequenceStepId, useAccountSetup } from '@lib/hooks/useAccountSetup'
import type { DelegationBudget } from '@lib/hooks/useDelegationBudget'
import { useManagerSecurity } from '@lib/hooks/useManagerSecurity'
import { formatEther, parseEther, type Address } from 'viem'

type AccountSetupHook = ReturnType<typeof useAccountSetup>

/** The card's element id: the header's low-balance badge links here. */
export const VOTING_ACCOUNT_SETUP_ID = 'voting-account'

const fmt = (wei: bigint) => `${Number(formatEther(wei)).toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`

/** Amount input + submit, shared by the funding step, the top-up and the withdrawal. */
function AmountForm({
  id,
  label,
  defaultAmount,
  cta,
  action,
}: {
  id: string
  label: string
  defaultAmount: string
  cta: string
  action: (wei: bigint) => Promise<void>
}) {
  const { state, run, authenticated } = useTxAction()
  const [amount, setAmount] = useState(defaultAmount)
  const parsed = (() => {
    if (!amount.trim()) return { wei: 0n, problem: 'Enter an amount.' }
    try {
      const wei = parseEther(amount.trim())
      return wei > 0n ? { wei, problem: '' } : { wei, problem: 'Enter an amount above 0.' }
    } catch {
      return { wei: 0n, problem: `Enter a number of ${CURRENCY_SYMBOL}, such as 1 or 0.5.` }
    }
  })()
  const hintId = `${id}-hint`

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (parsed.problem) return
    run(() => action(parsed.wei))
  }

  return (
    <form onSubmit={onSubmit} className="mt-3 flex flex-wrap items-end gap-3">
      <div className="w-40">
        <Field id={id} label={label}>
          <input
            id={id}
            inputMode="decimal"
            className={`${inputCls} font-mono`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={!!parsed.problem}
            aria-describedby={parsed.problem ? hintId : undefined}
          />
        </Field>
      </div>
      <SubmitButton busy={state.kind === 'busy'} authenticated={authenticated} disabled={!!parsed.problem}>
        {cta}
      </SubmitButton>
      {parsed.problem && (
        <p id={hintId} className="basis-full text-xs text-white/50">
          {parsed.problem}
        </p>
      )}
      {state.kind === 'error' && (
        <div className="basis-full">
          <TxError message={state.message} />
        </div>
      )}
    </form>
  )
}

function StepIcon({ status }: { status: 'done' | 'current' | 'waiting' }) {
  const [glyph, cls] =
    status === 'done' ? ['✓', 'text-ib-brand'] : status === 'current' ? ['●', 'text-white'] : ['○', 'text-white/40']
  return (
    <span aria-hidden className={`inline-flex h-4 w-4 items-center justify-center text-sm ${cls}`}>
      {glyph}
    </span>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="text-sm text-white/60">{label}</span>
      <span className="font-mono text-sm tabular-nums text-white/90">{children}</span>
    </div>
  )
}

/** What each step does, as the user reads it. */
const STEP_TITLE: Record<SetupSequenceStepId, string> = {
  'create-key': 'Create this browser’s key',
  'send-float-and-budget': 'Send your budget and the key’s gas',
  'send-float': 'Send the key’s gas',
  'deploy-voting-account': 'Create your voting account',
  'forward-budget': 'Move the budget to your voting account',
  'fund-budget': 'Fund your delegation budget',
  'approve-deposit': 'Approve your voting account for deposits only',
  'deploy-manager': 'Create your delegation manager',
  'sign-add-signer': 'Let this browser’s key sign for your delegation manager',
  'submit-add-signer': 'Send that change',
  'sign-manager-link': 'Link your voting account to your delegation manager',
  'publish-manager-link': 'Share the link on Intuition',
}

/** Who acts, said on every step (ADR 0070). */
const ACTOR: Record<SetupActor, string> = {
  'wallet-tx': 'Wallet popup · transaction',
  'wallet-signature': 'Wallet popup · signature',
  key: 'This browser’s key · no popup',
  publisher: 'Quest publisher · no popup',
}

type StepRun = { phase: 'waiting' } | SetupProgressEvent

/** Parses a typed amount of TRUST: the wei, or the line saying what is wrong. */
function parseAmount(value: string): { wei: bigint; problem: string } {
  if (!value.trim()) return { wei: 0n, problem: 'Enter an amount.' }
  try {
    const wei = parseEther(value.trim())
    return wei > 0n ? { wei, problem: '' } : { wei, problem: 'Enter an amount above 0.' }
  } catch {
    return { wei: 0n, problem: `Enter a number of ${CURRENCY_SYMBOL}, such as 1 or 0.5.` }
  }
}

/** The float's starting value: 1 TRUST lasts a long time on this chain (ADR 0070); the user may change it. */
const DEFAULT_FLOAT = '1'

/**
 * The setup in one guided sequence (ADRs 0042, 0065, 0070): the budget and
 * the key's gas typed once, then every step in order, each saying who acts.
 * A step that failed shows why; running again resumes from the chain.
 */
function SetupSequence({ hook, steps, popups, needsBudget }: { hook: AccountSetupHook; steps: Array<{ id: SetupSequenceStepId; by: SetupActor }>; popups: number; needsBudget: boolean }) {
  const { state, run, authenticated } = useTxAction()
  const [budget, setBudget] = useState('')
  const [float, setFloat] = useState(DEFAULT_FLOAT)
  const [progress, setProgress] = useState<Partial<Record<SetupSequenceStepId, StepRun>>>({})
  const budgetParsed = needsBudget ? parseAmount(budget) : { wei: 0n, problem: '' }
  const floatParsed = parseAmount(float)
  const problem = budgetParsed.problem || floatParsed.problem

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (problem) return
    setProgress({})
    run(() =>
      hook.run(
        { amounts: { budget: budgetParsed.wei, float: floatParsed.wei } },
        (id, event) => setProgress((prev) => ({ ...prev, [id]: event })),
      ),
    )
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-4">
        {needsBudget && (
          <div className="w-44">
            <Field id="setup-budget" label={`Budget (${CURRENCY_SYMBOL})`} hint="What your delegates may vote with for you.">
              <input
                id="setup-budget"
                inputMode="decimal"
                className={`${inputCls} font-mono`}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                aria-invalid={!!budgetParsed.problem && budget !== ''}
              />
            </Field>
          </div>
        )}
        <div className="w-44">
          <Field id="setup-float" label={`Key gas (${CURRENCY_SYMBOL})`} hint="Pays this browser’s key for the transactions it sends.">
            <input
              id="setup-float"
              inputMode="decimal"
              className={`${inputCls} font-mono`}
              value={float}
              onChange={(e) => setFloat(e.target.value)}
              aria-invalid={!!floatParsed.problem}
            />
          </Field>
        </div>
      </div>

      <ol className="space-y-2">
        {steps.map((s, i) => {
          const p = progress[s.id] ?? { phase: 'waiting' }
          const icon = p.phase === 'done' ? 'done' : p.phase === 'start' || p.phase === 'confirming' ? 'current' : 'waiting'
          return (
            <li key={s.id} className={`rounded-lg border p-3 ${icon === 'current' ? 'border-white/30' : 'border-white/10'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <StepIcon status={icon} />
                <span className="text-white/90">
                  {i + 1}. {STEP_TITLE[s.id]}
                </span>
                <span className="ml-auto text-xs text-white/50">{ACTOR[s.by]}</span>
              </div>
              {p.phase === 'confirming' && (
                <a href={`${BLOCK_EXPLORER_URL}/tx/${p.hash}`} target="_blank" rel="noreferrer" className="ml-6 mt-1 inline-block font-mono text-xs text-white/50 underline hover:text-gray-200">
                  tx {p.hash.slice(0, 10)}… ↗
                </a>
              )}
              {p.phase === 'failed' && <p role="alert" className="ml-6 mt-1 break-words text-xs text-ib-red">{p.message}</p>}
            </li>
          )
        })}
      </ol>

      <p className="text-sm text-white/70">
        Asks your wallet for <span className="font-mono tabular-nums">{popups}</span> {popups === 1 ? 'popup' : 'popups'}; this
        browser’s key does the rest. If it stops, run it again: it resumes where it stopped.
      </p>
      {problem && (budget !== '' || !needsBudget) && <p className="text-xs text-white/50">{problem}</p>}
      <SubmitButton busy={state.kind === 'busy'} authenticated={authenticated} disabled={!!problem}>
        Set up
      </SubmitButton>
      {state.kind === 'error' && <TxError message={state.message} />}
    </form>
  )
}

const short = (a: Address) => `${a.slice(0, 6)}…${a.slice(-4)}`

/**
 * The voting account and the delegation manager behind it
 * (spec/plan/delegation-manager.md "Setup", ADRs 0042, 0070): the setup in
 * one sequence, resumed from chain state, then the budget, the casts it
 * covers, this browser's key and its gas, top-ups and the withdrawal, and the
 * Security section. A lost key is recovered there, not by the setup: the
 * recovery also removes the keys the user picks and re-signs the ticked
 * delegations (ADR 0057).
 */
export function VotingAccountSetup({ hook, budget }: { hook: AccountSetupHook; budget: DelegationBudget | null }) {
  const { status } = hook
  const security = useManagerSecurity()

  if (status.kind === 'no-wallet') return null
  if (status.kind === 'loading') {
    return <p className="text-sm text-white/50">Loading your voting account…</p>
  }
  if (status.kind === 'no-client' || status.kind === 'failed') {
    return (
      <p role="alert" className="text-sm text-ib-red">
        Your voting account couldn’t be read:{' '}
        {status.kind === 'no-client'
          ? `no connection to ${INTUITION.chain.name} (chain ${INTUITION.chain.id}).`
          : `${status.message.replace(/\.+$/, '')}. Refresh the page to retry.`}
      </p>
    )
  }

  const { state, steps, popups, blocked } = status.setup
  const accountReady = status.setup.ready

  return (
    <section
      id={VOTING_ACCOUNT_SETUP_ID}
      tabIndex={-1}
      aria-labelledby="voting-account-title"
      className="w-full rounded-2xl border border-white/10 bg-ib-card p-4 text-white focus-visible:outline-none sm:p-6"
    >
      <h2 id="voting-account-title" className="text-xl font-semibold text-white">
        Voting account
      </h2>
      <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-ib-text">
        {accountReady
          ? `It holds the ${CURRENCY_SYMBOL} your votes through this browser and your delegates’ votes use. Every vote lands on your wallet.`
          : `Set up once: a voting account that holds your budget, and a key in this browser that votes and delegates without a wallet popup. Every vote lands on your wallet.`}
      </p>

      <div className="mt-4 divide-y divide-white/5">
        <Row label="Account">
          <a
            href={`${BLOCK_EXPLORER_URL}/address/${state.votingAccount}`}
            target="_blank"
            rel="noreferrer"
            className="break-all underline hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/40"
          >
            {state.votingAccount} <span aria-hidden>↗</span>
          </a>
        </Row>
        <Row label="Budget">{fmt(state.budget)}</Row>
        {state.key && (
          <Row label="This browser’s key">
            <span title={state.key}>{short(state.key)}</span> · gas {fmt(state.keyFloat)}
          </Row>
        )}
        {accountReady && (
          <Row label="Casts covered">
            {budget?.casts != null ? `${budget.casts.toString()} at ${fmt(budget.totalPerQuest)} per quest` : 'No delegates yet'}
          </Row>
        )}
      </div>

      {accountReady && budget?.low && (
        <p role="status" className="mt-3 text-sm text-amber-400">
          Covers fewer than {LOW_BALANCE_CASTS.toString()} casts at {fmt(budget.totalPerQuest)} per quest: add funds so
          your delegates can keep voting for you.
        </p>
      )}

      {blocked ? (
        <p role="alert" className="mt-4 text-sm text-amber-400">
          {blocked === 'manager-taken-over'
            ? 'Your wallet is no longer a signer of your delegation manager: someone holding a browser key removed it. Revoke everything, then set up again.'
            : 'Two live manager links name your wallet. Revoke everything, then set up again.'}
        </p>
      ) : !accountReady && !needsRecovery(security) ? (
        <SetupSequence hook={hook} steps={steps} popups={popups} needsBudget={state.budget === 0n} />
      ) : null}

      {accountReady && (
        <div className="mt-2 flex flex-wrap gap-x-10">
          <AmountForm id="va-topup" label={`Add ${CURRENCY_SYMBOL}`} defaultAmount="" cta="Top up" action={hook.fundBudget} />
          {state.key && (
            <AmountForm
              id="key-topup"
              label={`Key gas (${CURRENCY_SYMBOL})`}
              defaultAmount={DEFAULT_FLOAT}
              cta="Top up key"
              action={async (wei) => void (await hook.topUpKey(wei))}
            />
          )}
          {state.budget > 0n && (
            <AmountForm
              id="va-withdraw"
              label={`Withdraw ${CURRENCY_SYMBOL}`}
              defaultAmount={formatEther(state.budget)}
              cta="Withdraw"
              action={hook.withdraw}
            />
          )}
        </div>
      )}
      {accountReady && (
        <p className="mt-3 text-xs text-white/45">
          Top-ups take one wallet popup. Withdrawing takes two: a signature for the voting account, then the transaction
          that runs it.
        </p>
      )}
      <ManagerSecurity security={security} />
    </section>
  )
}
