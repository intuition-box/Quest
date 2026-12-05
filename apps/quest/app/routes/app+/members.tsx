import { useState, type FormEvent } from 'react'

import {
  Field,
  inputCls,
  SubmitButton,
  TxError,
  useTxAction,
} from '@components/quest/forms'
import {
  AccountPicker,
  accountName,
  addressGradient,
  shortAddress,
  type AccountStatus,
} from '@components/quest/AccountPicker'
import { StakeDistribution } from '@components/vote/StakeDistribution'
import { CURRENCY_SYMBOL, MEMBER_ORGS, MEMBER_PREDICATES, QUEST_ADMINS } from '@consts/general'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { useProtocolConfig } from '@lib/intuition/multivault'
import { INTUITION } from '@lib/intuition/network'
import { useMembershipClaims, useNominate } from '@lib/quest/members'
import { useQuestMembers } from '@lib/quest/standings'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { useLoaderData } from '@remix-run/react'
import { getUser } from '@server/auth'
import { useQueryClient } from '@tanstack/react-query'
import { formatEther, getAddress, isAddress, parseEther } from 'viem'

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await getUser(request)
  return json({ userAddress: user?.wallet?.address ?? undefined })
}

const short = shortAddress
const avatar = addressGradient

/**
 * Intuition.box members: who is approved (an approver backs the claim with a
 * FOR stake), and the open vote where anyone signals who should be a member.
 */
export default function Members() {
  const { userAddress } = useLoaderData<typeof loader>()
  const { members, isLoading: loadingMembers } = useQuestMembers()
  const claims = useMembershipClaims(userAddress)

  // Display name per address: the account atom's label (ENS when known)
  const names = new Map<string, string>()
  for (const t of claims.data?.triples ?? []) {
    const data = t.subject?.data
    if (data && isAddress(data)) names.set(getAddress(data), t.subject?.label ?? data)
  }
  const nameOf = (a: string) => {
    return accountName(names.get(a))
  }

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-white">Intuition.box members</h1>
      <p className="mt-2 max-w-[64ch] text-[15px] leading-relaxed text-ib-text">
        Members pick the quest winners: each member’s vote counts once, whatever they stake.
        Anyone can say who should be a member.
      </p>

      <aside className="mt-6 rounded-2xl border border-amber-400/25 bg-amber-400/[0.05] p-4 text-sm leading-relaxed text-white/75 sm:p-5">
        <p className="font-medium text-amber-200">Interim rule</p>
        <p className="mt-1 max-w-[80ch]">
          Until we agree on clear membership rules, a small group of long-term contributors
          chooses the Intuition.box members. A member is approved when one of them stakes FOR on
          the claim <Code>account — {MEMBER_PREDICATES[0]} — {MEMBER_ORGS[0]}</Code>. Everyone
          else’s FOR and AGAINST stakes don’t approve anyone on their own, but they show the
          group who the community wants.
        </p>
        <p className="mt-2 text-white/50">
          Approvers ({QUEST_ADMINS.length}):{' '}
          {QUEST_ADMINS.map((a, i) => (
            <span key={a}>
              {i > 0 && ', '}
              <AddressLink address={a} />
            </span>
          ))}
        </p>
      </aside>

      <section className="mt-10">
        <h2 className="text-xl font-semibold text-white">
          Approved members{!loadingMembers && <span className="text-white/45"> · {members.length}</span>}
        </h2>
        {loadingMembers ? (
          <p className="mt-4 text-white/50">Loading members…</p>
        ) : members.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-white/10 px-5 py-8 text-center text-white/55">
            No approved members yet.
          </p>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {members.map((a) => (
              <li
                key={a}
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-ib-card px-4 py-3"
              >
                <span aria-hidden className="h-9 w-9 shrink-0 rounded-full" style={{ background: avatar(a) }} />
                <span className="min-w-0">
                  {nameOf(a) ? (
                    <>
                      <span className="block truncate font-medium text-white">{nameOf(a)}</span>
                      <AddressLink address={a} className="text-xs" />
                    </>
                  ) : (
                    <>
                      <span className="block truncate font-mono font-medium text-white" title={a}>
                        {short(a)}
                      </span>
                      <a
                        href={`${INTUITION.explorerUrl}/address/${a}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-white/50 hover:text-white hover:underline"
                      >
                        View on explorer ↗
                      </a>
                    </>
                  )}
                </span>
                <span className="ml-auto shrink-0 rounded-full border border-ib-brand/30 bg-ib-brand/10 px-2 py-0.5 text-[11px] font-medium text-ib-brand">
                  Approved
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-12">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold text-white">Who should be a member?</h2>
          <p className="max-w-[70ch] text-[15px] leading-relaxed text-ib-text">
            Stake FOR the people you think should be members, AGAINST the ones who shouldn’t.
            Approved or not, every nominee is listed here.
          </p>
        </div>
        <div className="mt-4">
          {claims.isLoading ? (
            <p className="text-white/50">Loading nominations…</p>
          ) : claims.error ? (
            <p className="text-ib-red">Nominations couldn’t be loaded. Refresh the page.</p>
          ) : claims.data?.triples.length ? (
            <StakeDistribution
              triplesData={claims.data}
              userAddress={userAddress}
              claimHint={{
                noun: 'account',
                stakes: 'Staking FOR says this person should be a member, AGAINST says they shouldn’t.',
              }}
            />
          ) : (
            <p className="text-white/50">No nominations yet.</p>
          )}
        </div>
      </section>

      <section className="mt-12">
        <Nominate
          statusOf={(a) => (members.includes(a as `0x${string}`) ? 'member' : names.has(a) ? 'nominated' : undefined)}
        />
      </section>
    </div>
  )
}

/** Parses a TRUST amount; null when invalid. */
const toWei = (v: string) => {
  try {
    return v.trim() ? parseEther(v.trim()) : null
  } catch {
    return null
  }
}
const fmt = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${CURRENCY_SYMBOL}`

function Nominate({ statusOf }: { statusOf: (address: string) => AccountStatus }) {
  const nominate = useNominate()
  const queryClient = useQueryClient()
  const { data: config } = useProtocolConfig()
  const { state, run, authenticated } = useTxAction()
  const [address, setAddress] = useState('')
  const [amount, setAmount] = useState('0.01')
  const [done, setDone] = useState<{ address: string; created: boolean; stake: bigint } | null>(null)
  const [syncing, setSyncing] = useState(false)

  const trimmed = address.trim()
  const addressError =
    trimmed && !isAddress(trimmed) ? 'Enter a wallet address: 0x followed by 40 characters.' : ''
  const stake = toWei(amount)
  const minDeposit = config?.minDeposit ?? 0n
  const stakeError =
    stake === null
      ? 'Enter an amount.'
      : stake < minDeposit
        ? `At least ${fmt(minDeposit)}.`
        : ''
  const valid = isAddress(trimmed) && !stakeError && stake !== null

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!valid) return
    run(async () => {
      const res = await nominate(trimmed, stake!)
      setDone({ address: getAddress(trimmed), created: res.created, stake: stake! })
      setAddress('')
      setSyncing(true)
      try {
        await refreshAfterTx(queryClient, [res.hash])
      } finally {
        setSyncing(false)
      }
    })
  }

  return (
    <form
      onSubmit={onSubmit}
      className="max-w-2xl space-y-4 rounded-2xl border border-white/10 bg-ib-card p-5 md:p-6"
    >
      <div>
        <h2 className="text-xl font-semibold text-white">Nominate someone</h2>
        <p className="mt-1 text-[15px] leading-relaxed text-ib-text">
          Publishes <Code>account — {MEMBER_PREDICATES[0]} — {MEMBER_ORGS[0]}</Code> and stakes FOR
          on it, in one transaction. It doesn’t make them a member: an approver still has to back it.
          If they’re already nominated, your stake is added to the claim.
        </p>
      </div>
      <Field
        id="nominee"
        label="Who"
        hint={addressError || 'Click to see people active in quests, or search any Intuition account.'}
      >
        <AccountPicker
          id="nominee"
          value={address}
          onChange={(v) => {
            setAddress(v)
            setDone(null)
          }}
          statusOf={statusOf}
          invalid={!!addressError}
        />
      </Field>
      <Field
        id="nominee-stake"
        label={`Your FOR stake (${CURRENCY_SYMBOL})`}
        hint={stakeError || 'Deposited on the FOR side of the claim. You can withdraw it later.'}
      >
        <input
          id="nominee-stake"
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          className={`${inputCls} max-w-48 tabular-nums`}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!!stakeError}
        />
      </Field>
      {config && stake !== null && !stakeError && (
        <p className="text-sm text-white/65">
          You pay <span className="text-white">{fmt(config.tripleCost + stake)}</span> if the claim is
          new (creation fee {fmt(config.tripleCost)} + stake), or {fmt(stake)} if it already exists.
          Creating their account atom first, when missing, adds {fmt(config.atomCost)} and one
          transaction.
        </p>
      )}
      {state.kind === 'error' && <TxError message={state.message} />}
      {done && (
        <p className="text-sm text-ib-brand">
          {done.created ? 'Nominated' : 'Staked on the nomination of'} {short(done.address)} with{' '}
          {fmt(done.stake)} FOR.{' '}
          {syncing ? (
            <span className="text-white/60">Updating the list…</span>
          ) : (
            'The list above is up to date.'
          )}
        </p>
      )}
      <SubmitButton
        busy={state.kind === 'busy'}
        authenticated={authenticated}
        disabled={authenticated && !valid}
      >
        Nominate and stake
      </SubmitButton>
    </form>
  )
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="whitespace-nowrap rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.85em] text-white/85">
      {children}
    </code>
  )
}

function AddressLink({ address, className = '' }: { address: string; className?: string }) {
  const a = isAddress(address) ? getAddress(address) : address
  return (
    <a
      href={`${INTUITION.explorerUrl}/address/${a}`}
      target="_blank"
      rel="noreferrer"
      className={`font-mono text-white/55 hover:text-white hover:underline ${className}`}
      title={a}
    >
      {short(a)}
    </a>
  )
}
