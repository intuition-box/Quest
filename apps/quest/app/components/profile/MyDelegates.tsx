import { useEffect, useState, type FormEvent } from 'react'

import { MultiSlider } from '@0xintuition/buildproof_ui'

import { AccountPicker, addressGradient, shortAddress } from '@components/quest/AccountPicker'
import { DelegateSignal, type SignalView } from '@components/profile/DelegateSignal'
import { Field, inputCls, SubmitButton, TxError, useTxAction } from '@components/quest/forms'
import { CURRENCY_SYMBOL } from '@consts/general'
import { capOf, clampShare, sharesOfCaps, type DelegateRow } from '@lib/delegation/delegate-split'
import { planSave } from '@lib/delegation/relay-plan'
import { useDelegateSignals } from '@lib/hooks/useDelegateSignals'
import type { GivenDelegation, useMyDelegations } from '@lib/hooks/useMyDelegations'
import { formatEther, getAddress, isAddress, isAddressEqual, parseEther, type Address, type Hex } from 'viem'

type MyDelegationsHook = ReturnType<typeof useMyDelegations>

/** A quest a delegation may be limited to: id and title. */
export type DomainQuest = { id: string; title: string }

type EditRow = DelegateRow & { key: string }

const fmt = (wei: bigint) => `${Number(formatEther(wei)).toFixed(4).replace(/\.?0+$/, '')} ${CURRENCY_SYMBOL}`

const pillCls =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50'

/** The editor's starting point: the live delegations, their caps as shares of their sum. */
function fromLive(delegations: GivenDelegation[]): { total: string; rows: EditRow[] } {
  const total = delegations.reduce((sum, d) => sum + d.cap, 0n)
  const shares = sharesOfCaps(delegations.map((d) => d.cap))
  return {
    total: total > 0n ? formatEther(total) : '',
    rows: delegations.map((d, i) => ({
      key: d.hash,
      delegate: d.delegate,
      percent: shares[i],
      domainId: d.domainId,
      current: d.hash,
    })),
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What the signatures of a save are for: "2 delegations, 6 relays of the voices you carry, 1 revocation". */
function cost(plan: { sign: unknown[]; signRelays: unknown[]; revoke: unknown[] }): string {
  return [
    plan.sign.length > 0 && count(plan.sign.length, 'delegation', 'delegations'),
    plan.signRelays.length > 0 && `${count(plan.signRelays.length, 'relay', 'relays')} of the voices you carry`,
    plan.revoke.length > 0 && '1 revocation',
  ]
    .filter(Boolean)
    .join(', ')
}

const toWei = (v: string) => {
  try {
    return v.trim() ? parseEther(v.trim()) : null
  } catch {
    return null
  }
}

function Person({ address, member }: { address: Address; member: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span aria-hidden className="h-8 w-8 shrink-0 rounded-full" style={{ background: addressGradient(address) }} />
      <span className="truncate font-mono text-sm text-white" title={address}>
        {shortAddress(address)}
      </span>
      {member && (
        <span className="shrink-0 rounded-full border border-ib-brand/30 bg-ib-brand/10 px-2 py-0.5 text-[11px] text-ib-brand">
          Member
        </span>
      )}
    </span>
  )
}

function RevokeButton({ label, action }: { label: string; action: () => Promise<void> }) {
  const { state, run } = useTxAction()
  return (
    <span className="flex flex-col items-end gap-1">
      <button type="button" className={pillCls} disabled={state.kind === 'busy'} onClick={() => run(action)} aria-label={label}>
        {state.kind === 'busy' ? 'Confirm in your wallet…' : 'Revoke'}
      </button>
      {state.kind === 'error' && <TxError message={state.message} />}
    </span>
  )
}

/**
 * "My delegates" (spec/plan/profile.md, ADR 0015): a total per quest, one
 * slider per delegate (shares sum to 100 %, cap = total × share), a domain per
 * delegation, the relays under each delegate, and revoke. Saving revokes what
 * changed and signs and publishes what is new, and passes on every voice the
 * wallet carries at the same shares (ADR 0017); the editor says how many
 * signatures that asks for before the first popup.
 */
export function MyDelegates({
  hook,
  funded,
  quests,
  isMember,
  signalSource,
}: {
  hook: MyDelegationsHook
  /** The voting account is set up and funded: signing is allowed (spec/plan/voting-account.md "Decided" 1). */
  funded: boolean
  quests: DomainQuest[]
  isMember: (address: string) => boolean
  /** What the signal on a delegate is read from (ADR 0021): every quest with its status, the members who rank entries, the curve. */
  signalSource: { quests: ReadonlyArray<{ id: string; title: string; status: string; endDate: string }>; members: readonly string[]; curveId: string }
}) {
  const { data, collectionId, save, revoke } = hook
  const live = data?.kind === 'found' ? data.delegations : null
  const [total, setTotal] = useState('')
  const [rows, setRows] = useState<EditRow[]>([])
  const [picked, setPicked] = useState('')
  const { state, run, authenticated } = useTxAction()
  const pickedAddress = isAddress(picked.trim()) ? getAddress(picked.trim()) : null
  // one query covers the delegates listed and the one being picked
  const signals = useDelegateSignals({
    ...signalSource,
    delegates: [...rows.map((r) => r.delegate), ...(pickedAddress ? [pickedAddress] : [])],
  })
  const signalView = (address: Address): SignalView =>
    signals.error ? { kind: 'error', message: signals.error.message.split('\n')[0] } : signals.isLoading ? { kind: 'loading' } : { kind: 'ready', signal: signals.signals[getAddress(address)] }

  // the editor restarts from chain state whenever the live delegations change
  const liveKey = live?.map((d) => d.hash).join(',') ?? ''
  useEffect(() => {
    if (!live) return
    const start = fromLive(live)
    setTotal(start.total)
    setRows(start.rows)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey])

  if (!data) return <p className="text-sm text-white/50">Loading your delegates…</p>
  if (data.kind === 'predicate-missing') {
    return (
      <p role="status" className="rounded-xl border border-dashed border-white/10 px-5 py-6 text-sm text-white/55">
        Delegations are published on Intuition with the “{data.label}” predicate, which doesn’t exist on this network
        yet. Delegating opens once it is created.
      </p>
    )
  }
  if (!collectionId) return null

  const totalWei = toWei(total)
  const shares = Object.fromEntries(rows.map((r) => [r.key, r.percent]))
  const sum = Math.round(rows.reduce((s, r) => s + r.percent, 0) * 100) / 100
  const domainLabel = (id: Hex) =>
    id.toLowerCase() === collectionId.toLowerCase()
      ? 'Every quest'
      : (quests.find((q) => q.id.toLowerCase() === id.toLowerCase())?.title ?? shortAddress(id))
  const domainOptions = [
    { id: collectionId, title: 'Every quest' },
    ...quests,
    // a delegation limited to a quest no longer listed keeps its option
    ...rows
      .filter((r) => r.domainId.toLowerCase() !== collectionId.toLowerCase() && !quests.some((q) => q.id.toLowerCase() === r.domainId.toLowerCase()))
      .map((r) => ({ id: r.domainId, title: shortAddress(r.domainId) })),
  ]
  // what saving would do, as the hook will plan it: which live delegations it revokes, whether it signs, which relays
  const plan = planSave({ total: totalWei ?? 0n, rows, current: live ?? [], voices: data.voices, relays: data.relays })
  const revoking = new Set(plan.kind === 'ok' ? plan.revoke.map((d) => d.hash) : [])
  const changed = (r: EditRow) => !!r.current && revoking.has(r.current)
  const signs = plan.kind === 'ok' && plan.sign.length > 0
  const update = (key: string, patch: Partial<EditRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const add = () => {
    if (!pickedAddress) return
    setRows((prev) => [
      ...prev,
      { key: `new:${pickedAddress}:${prev.length}`, delegate: pickedAddress, percent: Math.max(0, Math.round((100 - sum) * 100) / 100), domainId: collectionId },
    ])
    setPicked('')
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    run(() => save({ total: totalWei ?? 0n, rows }))
  }

  return (
    <form onSubmit={onSubmit} className="rounded-2xl border border-white/10 bg-ib-card p-4 text-white sm:p-6">
      <div className="w-48">
        <Field id="delegates-total" label={`Total per quest (${CURRENCY_SYMBOL})`} hint="The most your delegates spend for you on one quest, all together.">
          <input
            id="delegates-total"
            inputMode="decimal"
            className={`${inputCls} font-mono`}
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            aria-invalid={totalWei === null && total.trim() !== ''}
          />
        </Field>
      </div>

      {rows.length === 0 ? (
        <p className="mt-5 rounded-xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-white/55">
          No delegates yet. Add someone below: they will vote for you, with their own split, on the quests you choose.
        </p>
      ) : (
        <ul className="mt-5 space-y-3">
          {rows.map((r) => {
            const given = live?.find((l) => l.hash === r.current)
            const cap = totalWei !== null ? capOf(totalWei, r.percent) : null
            return (
              <li key={r.key} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Person address={r.delegate} member={isMember(r.delegate)} />
                  <div className="flex items-center gap-2">
                    {given && !changed(r) && <span className="text-xs text-white/45">Signed</span>}
                    {given && changed(r) && <span className="text-xs text-amber-400">Saving revokes and re-signs it</span>}
                    {!given && <span className="text-xs text-white/45">New</span>}
                    {given ? (
                      <RevokeButton label={`Revoke the delegation to ${r.delegate}`} action={() => revoke(given)} />
                    ) : (
                      <button
                        type="button"
                        className={pillCls}
                        onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        aria-label={`Remove ${r.delegate}`}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <label className="flex shrink-0 items-center gap-2 text-sm text-white/60">
                    Quests
                    <select
                      value={r.domainId}
                      onChange={(e) => update(r.key, { domainId: e.target.value as Hex /* an option value: a term id */ })}
                      className="rounded-full border border-white/10 bg-ib-card px-3 py-1.5 text-sm text-white focus:border-ib-brand/50 focus:outline-none focus:ring-2 focus:ring-ib-brand/30"
                    >
                      {domainOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="min-w-[240px] flex-1" role="group" aria-label={`Share of ${r.delegate}`}>
                    <MultiSlider
                      slider={{
                        id: r.key,
                        value: r.percent,
                        onChange: (value: number) => update(r.key, { percent: clampShare(shares, r.key, value) }),
                      }}
                    />
                  </div>
                  <span className="font-mono text-sm tabular-nums text-white/80">
                    {cap !== null ? `${fmt(cap)} per quest` : '—'}
                  </span>
                </div>
                <div className="mt-3 pl-11">
                  <DelegateSignal view={signalView(r.delegate)} />
                </div>
                {given && given.relays.length > 0 && (
                  <ul className="mt-2 space-y-1 pl-11 text-xs text-white/55">
                    {given.relays.map((relay) => (
                      <li key={`${relay.carrier}:${relay.delegate}:${relay.domainId}`}>
                        <span className="font-mono">{shortAddress(relay.carrier)}</span> relayed it to{' '}
                        <span className="font-mono">{shortAddress(relay.delegate)}</span>, {domainLabel(relay.domainId)}, cap{' '}
                        <span className="font-mono">{fmt(relay.cap)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[280px] flex-1">
          <label htmlFor="delegate-picker" className="mb-1.5 block text-sm font-medium text-white">
            Add a delegate
          </label>
          <AccountPicker
            id="delegate-picker"
            value={picked}
            onChange={setPicked}
            statusOf={(a) => (isMember(a) ? 'member' : undefined)}
            membersFirst
            invalid={picked.trim() !== '' && !pickedAddress}
          />
          {pickedAddress && (
            <div className="mt-2">
              <DelegateSignal view={signalView(pickedAddress)} />
            </div>
          )}
        </div>
        <button
          type="button"
          className={pillCls}
          onClick={add}
          disabled={
            !pickedAddress ||
            rows.some((r) => isAddressEqual(r.delegate, pickedAddress) && r.domainId.toLowerCase() === collectionId.toLowerCase())
          }
        >
          Add
        </button>
      </div>

      <div className="mt-6 space-y-3 border-t border-white/5 pt-4">
        <p className={`text-sm ${rows.length > 0 && sum !== 100 ? 'text-amber-400' : 'text-white/55'}`}>
          Shares: <span className="font-mono tabular-nums">{sum} %</span>
          {rows.length > 0 && sum !== 100 && ' — they must add up to 100 %.'}
        </p>
        <p className="max-w-[70ch] text-xs leading-relaxed text-white/45">
          A signed delegation cannot be modified. Saving a changed share or quest revokes the old delegation (a signature,
          then a transaction) and signs a new one. Each new delegation takes one signature, then up to two transactions to
          publish it on Intuition, where your delegate finds it.
          {data.voices.length > 0 &&
            ' The voices you carry go to your delegates at the same shares: one relay per voice and delegate, each a signature, published the same way. A changed share revokes its relays, one transaction each.'}
        </p>
        {plan.kind === 'invalid' && rows.length > 0 && sum === 100 && (
          <p role="status" className="text-sm text-amber-400">
            {plan.reason}
          </p>
        )}
        {plan.kind === 'ok' && plan.signatures === 0 && plan.transactions > 0 && (
          <p role="status" className="text-sm text-white/80">
            Saving asks for no signature, then{' '}
            <span className="font-mono tabular-nums">{plan.transactions}</span>{' '}
            {plan.transactions === 1 ? 'transaction' : 'transactions'} to revoke outdated relays.
          </p>
        )}
        {plan.kind === 'ok' && plan.signatures > 0 && (
          <p role="status" className="text-sm text-white/80">
            Saving asks for <span className="font-mono tabular-nums">{plan.signatures}</span>{' '}
            {plan.signatures === 1 ? 'signature' : 'signatures'} ({cost(plan)}), then up to{' '}
            <span className="font-mono tabular-nums">{plan.transactions}</span>{' '}
            {plan.transactions === 1 ? 'transaction' : 'transactions'}.
          </p>
        )}
        {!funded && (
          <p role="status" className="text-sm text-amber-400">
            Set up and fund your voting account above before you sign a delegation.
          </p>
        )}
        <SubmitButton busy={state.kind === 'busy'} authenticated={authenticated} disabled={!funded && signs}>
          {live && live.length > 0 ? 'Save changes' : 'Sign and publish'}
        </SubmitButton>
        {state.kind === 'error' && <TxError message={state.message} />}
        {state.kind === 'done' && <p className="text-sm text-ib-brand">Saved. Your delegates can find their delegations on Intuition.</p>}
      </div>
    </form>
  )
}
