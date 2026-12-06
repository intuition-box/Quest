import { useState, type FormEvent, type ReactNode } from 'react'

import { Field, inputCls, SubmitButton, TxError, useTxAction } from '@components/quest/forms'
import { BLOCK_EXPLORER_URL, CURRENCY_SYMBOL } from '@consts/general'
import { LOW_BALANCE, votingAccountReadError, type OnboardingStep } from '@lib/delegation/voting-account'
import { INTUITION } from '@lib/intuition'
import type { useVotingAccount } from '@lib/hooks/useVotingAccount'
import { formatEther, parseEther } from 'viem'

type VotingAccountHook = ReturnType<typeof useVotingAccount>

/** The card's element id: the vote button sends the user here until setup is done. */
export const VOTING_ACCOUNT_SETUP_ID = 'voting-account-setup'

const STEPS: Array<{ key: Exclude<OnboardingStep, 'ready'>; title: string; text: string }> = [
  {
    key: 'deploy',
    title: 'Create your voting account',
    text: 'One transaction deploys it. Only your wallet controls it.',
  },
  {
    key: 'fund',
    title: `Fund it with at least ${formatEther(LOW_BALANCE)} ${CURRENCY_SYMBOL}`,
    text: `It pays for your stakes. When you withdraw a stake, the ${CURRENCY_SYMBOL} comes back to your wallet, not here.`,
  },
  {
    key: 'approve',
    title: 'Approve it on the MultiVault',
    text: 'Lets it stake and withdraw in your wallet’s name, so every vote stays on your wallet.',
  },
  {
    key: 'sign',
    title: 'Sign your voting permission',
    text: `A free signature, no transaction. Your wallet may then vote with the account’s ${CURRENCY_SYMBOL}: MultiVault stakes and withdrawals only, always credited to your wallet.`,
  },
]

const ORDER: OnboardingStep[] = ['deploy', 'fund', 'approve', 'sign', 'ready']

const fmt = (wei: bigint) => `${Number(formatEther(wei)).toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`

/** Amount input + submit, shared by the funding step and the top-up. */
function FundForm({
  id,
  label,
  defaultAmount,
  cta,
  hook,
}: {
  id: string
  label: string
  defaultAmount: string
  cta: string
  hook: VotingAccountHook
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
    run(() => hook.fund(parsed.wei))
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

/** One-click step: a transaction or the signature. */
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
 * Onboarding of the voting account (spec/plan/quest-delegation.md steps 1-4), then its
 * balance, low-balance warning and top-up once it is ready.
 */
export function VotingAccountSetup({ hook }: { hook: VotingAccountHook }) {
  const { info, status } = hook

  if (status.kind === 'no-wallet') return null
  if (status.kind === 'loading') {
    return (
      <p id={VOTING_ACCOUNT_SETUP_ID} tabIndex={-1} className="mx-auto w-full max-w-4xl text-sm text-white/50 focus-visible:outline-none">
        Loading your voting account…
      </p>
    )
  }
  if (status.kind === 'no-client' || status.kind === 'failed') {
    return (
      <p
        id={VOTING_ACCOUNT_SETUP_ID}
        tabIndex={-1}
        role="alert"
        className="mx-auto w-full max-w-4xl text-sm text-ib-red focus-visible:outline-none"
      >
        {votingAccountReadError(status, INTUITION.chain)}
      </p>
    )
  }
  // status 'read' always carries the info it was built from
  if (!info) return null

  const { account, state, step } = info
  const ready = step === 'ready'
  const current = ORDER.indexOf(step)
  const shortfall = state.balance < LOW_BALANCE ? LOW_BALANCE - state.balance : LOW_BALANCE

  return (
    <section
      id={VOTING_ACCOUNT_SETUP_ID}
      tabIndex={-1}
      aria-labelledby="voting-account-title"
      className="mx-auto w-full max-w-4xl rounded-2xl border border-white/10 bg-ib-card p-4 text-white sm:p-6"
    >
      <h2 id="voting-account-title" className="text-xl font-semibold text-white">
        Your voting account
      </h2>
      <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-ib-text">
        {ready
          ? `Your votes go through it in one wallet confirmation. It holds the ${CURRENCY_SYMBOL} you vote with; the shares it buys land on your wallet.`
          : `Voting on a quest needs a voting account, set up once in four steps. It is yours: it holds the ${CURRENCY_SYMBOL} you vote with, every share it buys lands on your wallet, and each vote then takes one wallet confirmation.`}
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
      </div>

      {ready && state.lowBalance && (
        <p role="status" className="mt-3 text-sm text-amber-400">
          Below {fmt(LOW_BALANCE)}: add funds to keep voting. Withdrawals from your votes go back
          to your wallet, not here.
        </p>
      )}

      {ready ? (
        <FundForm
          id="va-topup"
          label={`Add ${CURRENCY_SYMBOL}`}
          defaultAmount={formatEther(shortfall)}
          cta="Add funds"
          hook={hook}
        />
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
                    {s.key === 'fund' && (
                      <FundForm
                        id="va-fund"
                        label={`Amount (${CURRENCY_SYMBOL})`}
                        defaultAmount={formatEther(shortfall)}
                        cta="Fund"
                        hook={hook}
                      />
                    )}
                    {s.key === 'approve' && <ActionForm cta="Approve" action={hook.approve} />}
                    {s.key === 'sign' && <ActionForm cta="Sign" action={hook.sign} />}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
