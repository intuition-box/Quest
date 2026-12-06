import { useState, type FormEvent, type ReactNode } from 'react'

import { Field, inputCls, SubmitButton, TxError, useTxAction } from '@components/quest/forms'
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from '@consts/general'
import { LOW_BALANCE_CASTS } from '@lib/delegation/delegate-split'
import type { SetupStep } from '@lib/delegation/voting-account'
import { INTUITION } from '@lib/intuition'
import { useBrowserKey } from '@lib/hooks/useBrowserKey'
import type { DelegationBudget } from '@lib/hooks/useDelegationBudget'
import type { useVotingAccount } from '@lib/hooks/useVotingAccount'
import { formatEther, parseEther } from 'viem'

type VotingAccountHook = ReturnType<typeof useVotingAccount>

/** The card's element id: the header's low-balance badge links here. */
export const VOTING_ACCOUNT_SETUP_ID = 'voting-account'

const STEPS: Array<{ key: Exclude<SetupStep, 'ready'>; title: string; text: string }> = [
  {
    key: 'deploy',
    title: 'Create your voting account',
    text: `One transaction deploys it. Only your wallet controls it. It holds the ${CURRENCY_SYMBOL} your delegates may vote with for you.`,
  },
  {
    key: 'approve',
    title: 'Approve it for deposits',
    text: 'Lets it deposit in your wallet’s name, so a vote a delegate casts for you lands on your wallet. Deposits only: it can never withdraw your positions.',
  },
  {
    key: 'fund',
    title: 'Fund your delegation budget',
    text: `Put in the ${CURRENCY_SYMBOL} your delegates may spend for you. You can top it up or take it back at any time.`,
  },
]

const ORDER: SetupStep[] = ['deploy', 'approve', 'fund', 'ready']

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

/** One-click step: one transaction. */
function ActionForm({ cta, action }: { cta: string; action: () => Promise<void> }) {
  const { state, run, authenticated } = useTxAction()
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        run(action)
      }}
      className="mt-3 space-y-2"
    >
      <SubmitButton busy={state.kind === 'busy'} authenticated={authenticated}>
        {cta}
      </SubmitButton>
      {state.kind === 'error' && <TxError message={state.message} />}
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

/**
 * The voting account (spec/plan/voting-account.md, ADR 0012): its setup in
 * three steps, resumed from chain state, then its balance, the casts it covers
 * at the total per quest, the low-balance alert, top-up and withdrawal.
 */
/**
 * "Sign in this browser" (ADR 0028): a key this browser keeps, registered as a
 * second signer of the voting account, signs delegations and revocations with
 * no wallet popup. Turning it on asks the wallet once (a signature, then a
 * transaction); turning it off asks for one transaction.
 */
function BrowserKeyControl() {
  const { state, isLoading, error, enable, remove } = useBrowserKey()
  if (isLoading) return null
  if (error) return <p className="mt-3 text-sm text-white/50">This browser’s signing key couldn’t be read: {error.message}</p>
  if (!state) return null
  const active = state.kind === 'active'
  return (
    <div className="mt-4 rounded-lg border border-white/10 bg-white/[0.02] p-3">
      <div className="text-sm font-medium text-white/90">
        {active ? 'This browser signs for your voting account' : 'Sign in this browser'}
      </div>
      <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-white/55">
        {active
          ? 'Delegations and revocations are signed here, with no wallet popup. The key never leaves this browser and can’t be copied out of it. It can spend your voting account’s balance, never your positions: keep the balance to what your delegates need. Remove it on a shared computer.'
          : 'Let this browser sign your delegations and revocations, so saving delegates needs no wallet popup. Your wallet registers a key this browser keeps and can’t export: once, a signature then a transaction. The key can spend your voting account’s balance, never your positions; your wallet can remove it at any time.'}
      </p>
      {state.kind === 'unregistered' && (
        <p className="mt-1 text-xs text-amber-400">This browser keeps a key your voting account no longer accepts: turn it on again or remove it.</p>
      )}
      <div className="flex flex-wrap gap-x-6">
        {!active && <ActionForm cta="Sign in this browser" action={enable} />}
        {state.kind !== 'none' && <ActionForm cta="Remove this browser’s key" action={remove} />}
      </div>
    </div>
  )
}

export function VotingAccountSetup({ hook, budget }: { hook: VotingAccountHook; budget: DelegationBudget | null }) {
  const { status } = hook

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

  const { account, state, step } = status.info
  const ready = step === 'ready'
  const current = ORDER.indexOf(step)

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
        {ready
          ? `It holds the ${CURRENCY_SYMBOL} your delegates vote with for you. Every vote they cast lands on your wallet; your own votes still go from your wallet directly.`
          : `Delegating needs a voting account, set up once in three steps. It is yours: it holds the budget your delegates vote with, and every vote they cast lands on your wallet. Your own votes don’t use it.`}
      </p>

      <div className="mt-4 divide-y divide-white/5">
        <Row label="Account">
          <a
            href={`${BLOCK_EXPLORER_URL}/address/${account.address}`}
            target="_blank"
            rel="noreferrer"
            className="break-all underline hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/40"
          >
            {account.address} <span aria-hidden>↗</span>
          </a>
        </Row>
        <Row label="Balance">{fmt(state.balance)}</Row>
        {ready && (
          <Row label="Casts covered">
            {budget?.casts != null
              ? `${budget.casts.toString()} at ${fmt(budget.totalPerQuest)} per quest`
              : 'No delegates yet'}
          </Row>
        )}
      </div>

      {ready && budget?.low && (
        <p role="status" className="mt-3 text-sm text-amber-400">
          Covers fewer than {LOW_BALANCE_CASTS.toString()} casts at {fmt(budget.totalPerQuest)} per quest: add funds so
          your delegates can keep voting for you.
        </p>
      )}

      {ready && <BrowserKeyControl />}

      {ready ? (
        <div className="mt-2 flex flex-wrap gap-x-10">
          <AmountForm
            id="va-topup"
            label={`Add ${CURRENCY_SYMBOL}`}
            defaultAmount=""
            cta="Top up"
            action={hook.fund}
          />
          {state.balance > 0n && (
            <AmountForm
              id="va-withdraw"
              label={`Withdraw ${CURRENCY_SYMBOL}`}
              defaultAmount={formatEther(state.balance)}
              cta="Withdraw"
              action={hook.withdraw}
            />
          )}
        </div>
      ) : (
        <ol className="mt-4 space-y-3">
          {STEPS.map((s, i) => {
            const index = ORDER.indexOf(s.key)
            const status = index < current ? 'done' : index === current ? 'current' : 'waiting'
            return (
              <li
                key={s.key}
                aria-current={status === 'current' ? 'step' : undefined}
                className={`rounded-lg border p-3 ${status === 'current' ? 'border-white/30' : 'border-white/10'}`}
              >
                <div className="flex items-center gap-2">
                  <StepIcon status={status} />
                  <span className={status === 'waiting' ? 'text-white/50' : 'text-white/90'}>
                    {i + 1}. {s.title}
                  </span>
                  <span className="sr-only">
                    {status === 'done' ? '(done)' : status === 'current' ? '(next)' : '(later)'}
                  </span>
                </div>
                {status === 'current' && (
                  <div className="ml-6">
                    <p className="mt-1 text-sm text-white/60">{s.text}</p>
                    {s.key === 'deploy' && <ActionForm cta="Create voting account" action={hook.deploy} />}
                    {s.key === 'approve' && <ActionForm cta="Approve for deposits" action={hook.approve} />}
                    {s.key === 'fund' && (
                      <AmountForm
                        id="va-fund"
                        label={`Amount (${CURRENCY_SYMBOL})`}
                        defaultAmount=""
                        cta="Fund"
                        action={hook.fund}
                      />
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {ready && (
        <p className="mt-3 text-xs text-white/45">
          Withdrawing takes two wallet popups: a signature for the voting account, then the transaction that runs it.
        </p>
      )}
    </section>
  )
}
