import { useMemo, useState } from 'react'

import { DelegateReputation } from '@components/profile/DelegateReputation'
import { AccountPicker, accountName, addressGradient, shortAddress } from '@components/quest/AccountPicker'
import { RELATIONS } from '@lib/delegation/atlas-signals'
import { RECOMMENDED_DELEGATES, choiceAdvice, equalShareText, toggleDelegate } from '@lib/delegation/onboarding-choice'
import { useAccountNames } from '@lib/hooks/useAccountNames'
import { useDelegateCandidates } from '@lib/hooks/useDelegateCandidates'
import { useDelegateReputation } from '@lib/hooks/useDelegateReputation'
import { getAddress, isAddress, type Address } from 'viem'

/** Candidates whose reputation is read: what fits a few screens of the list. */
const REPUTATION_LIMIT = 60
const { min: MIN, max: MAX } = RECOMMENDED_DELEGATES

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Where the count stands against the recommendation, in one line. */
function adviceLine(count: number): string {
  const advice = choiceAdvice(count)
  if (advice === 'none') return `Pick ${MIN} to ${MAX} people. Your voice is split equally between them to start.`
  if (advice === 'few') return `${MIN - count} more to reach the recommended ${MIN}. With few delegates, one who stays silent costs you a large part of your voice.`
  if (advice === 'many') return `More than ${MAX}: each share gets small, and a share under the minimum deposit is not cast.`
  return `Each starts with ${equalShareText(count)} of your voice. You set the exact shares next.`
}

/** Ten slots, filled as delegates are chosen; the recommended range is marked under them. */
function ChoiceMeter({ count }: { count: number }) {
  return (
    <div aria-hidden className="w-full max-w-md">
      <div className="flex gap-1">
        {Array.from({ length: MAX }, (_, i) => (
          <span key={i} className={`h-2 flex-1 rounded-full transition-colors ${i < count ? (count > MAX ? 'bg-ib-orange' : 'bg-ib-brand') : 'bg-white/10'}`} />
        ))}
      </div>
      <div className="mt-1.5 flex gap-1 text-[11px] text-white/40">
        <span style={{ flexGrow: MIN - 1, flexBasis: 0 }} />
        <span style={{ flexGrow: MAX - MIN + 1, flexBasis: 0 }} className="border-t border-white/25 pt-1 text-center">
          recommended
        </span>
      </div>
    </div>
  )
}

/**
 * The onboarding's choice of delegates (user, 2026-12-08): members first, then
 * the accounts that voted, each with what the graph says about it. Choosing
 * signs nothing; the set is handed to "My delegates", split in equal parts.
 */
export function ChooseDelegates({
  chosen,
  onChange,
  wallet,
  onContinue,
  onBack,
}: {
  chosen: Address[]
  onChange: (chosen: Address[]) => void
  wallet?: Address
  onContinue: () => void
  onBack: () => void
}) {
  const { candidates, memberCount, isLoading, error } = useDelegateCandidates(wallet)
  const [typed, setTyped] = useState('')
  const members = useMemo(() => new Set(candidates.filter((c) => c.member).map((c) => c.account)), [candidates])
  const isMember = useMemo(() => (a: string) => isAddress(a) && members.has(getAddress(a)), [members])

  // chosen through the search and not among the suggestions: listed first, so they can be taken out
  const listed = useMemo(() => new Set(candidates.map((c) => c.account)), [candidates])
  const extras = chosen.filter((a) => !listed.has(a))
  const shown = useMemo(
    () => [...extras.map((account) => ({ account, label: null as string | null, quests: 0, member: false })), ...candidates],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extras.join(','), candidates],
  )
  const read = useMemo(() => shown.slice(0, REPUTATION_LIMIT).map((c) => c.account), [shown])
  const reputation = useDelegateReputation({ delegates: read, isMember })
  const names = useAccountNames(shown.map((c) => c.account))
  const nameOf = (c: { account: Address; label: string | null }) => accountName(c.label) ?? names.nameOf(c.account)

  // most accounts carry no voice and have no attestation: their card stays bare
  const known = (account: Address) => {
    const { carried, atlas } = reputation.of(account)
    return (carried?.voices ?? 0) > 0 || (!!atlas && RELATIONS.some((r) => atlas[r].accounts.length > 0)) || (atlas?.skills.length ?? 0) + (atlas?.tools.length ?? 0) > 0
  }

  const count = chosen.length
  const advice = choiceAdvice(count)
  const self = wallet ? getAddress(wallet) : null
  const typedSelf = isAddress(typed.trim()) && getAddress(typed.trim()) === self

  const onPick = (value: string) => {
    const address = isAddress(value.trim()) ? getAddress(value.trim()) : null
    if (!address || address === self) return setTyped(value)
    if (!chosen.includes(address)) onChange([...chosen, address])
    setTyped('')
  }

  return (
    <section aria-labelledby="choose-title">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="choose-title" className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Choose your delegates
          </h2>
          <p className="mt-2 max-w-[62ch] text-[15px] leading-relaxed text-ib-text">
            They stake small amounts for you on every quest: beside your own vote when you cast one, as your whole vote
            when you don’t. Nothing is signed here, and you can change the list at any time.
          </p>
        </div>
        <div className="w-full lg:w-[26rem]">
          <label htmlFor="onboarding-search" className="mb-1.5 block text-xs text-white/50">
            Someone not listed? Search any Intuition account
          </label>
          <AccountPicker id="onboarding-search" value={typed} onChange={onPick} statusOf={(a) => (isMember(a) ? 'member' : undefined)} membersFirst invalid={typedSelf} />
          {typedSelf && (
            <p role="alert" className="mt-1.5 text-xs text-ib-red">
              That is your own wallet: your own vote is already yours.
            </p>
          )}
        </div>
      </div>

      <div className="sticky top-0 z-10 -mx-4 mt-5 border-y border-white/10 bg-ib-black/90 px-4 py-3 backdrop-blur">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="min-w-0 flex-1">
            <ChoiceMeter count={count} />
            <p role="status" className={`mt-2 text-sm ${advice === 'many' ? 'text-ib-orange' : 'text-white/70'}`}>
              <span className="font-mono tabular-nums text-white">{count}</span> chosen. {adviceLine(count)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              How it works
            </button>
            <button
              type="button"
              disabled={count === 0}
              onClick={onContinue}
              className="rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {count === 0 ? 'Choose at least one' : `Continue with ${plural(count, 'delegate', 'delegates')}`}
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-6 text-sm text-ib-red">
          The suggestions couldn’t be read: {(error instanceof Error ? error.message : String(error)).split('\n')[0]}. You can still search an account above.
        </p>
      ) : isLoading && shown.length === 0 ? (
        <p className="mt-6 text-sm text-white/50">Reading members and voters…</p>
      ) : shown.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-white/10 px-5 py-8 text-center text-sm text-white/55">
          Nobody has voted on a quest yet. Search an account above to choose it.
        </p>
      ) : (
        <ul className="mt-5 grid items-start gap-3 xl:grid-cols-2">
          {shown.map((c) => {
            const on = chosen.includes(c.account)
            const name = nameOf(c)
            return (
              <li key={c.account} className={`rounded-xl border transition-colors ${on ? 'border-ib-brand/60 bg-ib-brand/[0.06]' : 'border-white/10 bg-ib-card hover:border-white/25'}`}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange(toggleDelegate(chosen, c.account))}
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ib-brand/50"
                >
                  <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${on ? 'border-ib-brand bg-ib-brand text-ib-brand-dark' : 'border-white/25'}`}>
                    {on && (
                      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2.5 6.5 5 9l4.5-5.5" />
                      </svg>
                    )}
                  </span>
                  <span aria-hidden className={`h-9 w-9 shrink-0 rounded-full ring-2 ${c.member ? 'ring-ib-brand' : 'ring-transparent'}`} style={{ background: addressGradient(c.account) }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium text-white">{name}</span>
                      {c.member && <span className="shrink-0 rounded-full bg-ib-brand/10 px-2 py-0.5 text-[11px] font-medium text-ib-brand">Member</span>}
                    </span>
                    <span className="block truncate text-xs text-white/45">
                      {name === shortAddress(c.account) ? '' : `${shortAddress(c.account)} · `}
                      {c.quests > 0 ? `voted on ${plural(c.quests, 'quest', 'quests')}` : 'has not voted on a quest yet'}
                    </span>
                  </span>
                  {on && <span className="shrink-0 font-mono text-sm tabular-nums text-ib-brand">{equalShareText(count)}</span>}
                </button>
                {known(c.account) && (
                  <div className="px-4 pb-3">
                    <DelegateReputation reputation={reputation.of(c.account)} memberCount={memberCount} name={name} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

    </section>
  )
}
