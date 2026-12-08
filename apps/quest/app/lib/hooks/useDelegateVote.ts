import { useCallback, useState } from 'react'

import { buildManagerCallUserOp, deriveDelegationManager } from '@lib/delegation/delegation-manager'
import { planDelegateVote, type CounterStake, type DelegateVote, type NotCastReason } from '@lib/delegation/delegate-vote'
import { readDelegationWindow, windowStatus, type WindowStatus } from '@lib/delegation/delegation-window'
import { readOwnSplit } from '@lib/delegation/own-split'
import { findCarried } from '@lib/delegation/published-delegations'
import { readEntryWitness } from '@lib/delegation/quest-vote-enforcer'
import { chainCap, preflightCall, stakeOf, type DepositLine } from '@lib/delegation/vote'
import { META, QUEST_ADMINS } from '@consts/general'
import { multivaultV2Abi } from '@lib/intuition/abi'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { DEFAULT_SLIPPAGE_BPS } from '@lib/intuition/multivault'
import { scheduleWitnessCandidates, type ScheduleTriple } from '@lib/quest/schedule'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isAddressEqual, type Address, type Hex } from 'viem'

import { DELEGATION_CHAIN_ID, DELEGATION_KEY, DELEGATION_QUERY, useDelegationEnv } from './useDelegationEnv'
import { useDelegationManager } from './useDelegationManager'

/**
 * The delegate's vote for the voices it carries on one quest
 * (spec/plan/delegate-phase.md, ADRs 0013, 0015): in the delegation window,
 * every voice it carries, the amounts its own split gives each, and the
 * voices left out with their reason; then one `redeemDelegations` for all,
 * run by the wallet's delegation manager: the chains name it, not the wallet.
 * Revoked, expired and out-of-domain voices are not shown at all.
 */

/** The reasons a delegate sees; every other one hides the voice. */
const SHOWN = ['empty-balance', 'holds-other-side', 'below-minimum', 'used', 'shares-a-delegation', 'no-split'] as const
export type ShownReason = (typeof SHOWN)[number]
// widened to string[] only to call includes: the guard narrows the result back
const isShown = (reason: NotCastReason): reason is ShownReason => (SHOWN as readonly string[]).includes(reason)

export type VoiceOutcome =
  | { kind: 'cast'; deposits: DepositLine[]; scaled: boolean; dropped: CounterStake[] }
  | { kind: 'skipped'; reason: Exclude<ShownReason, 'below-minimum'> }
  /** `minDeposit`: the vault's minimum, read live, that a line falls under (ADR 0026). */
  | { kind: 'skipped'; reason: 'below-minimum'; minDeposit: bigint }

export type DelegateVoice = { hash: Hex; owner: Address; cap: bigint; budget: bigint; outcome: VoiceOutcome }

export type DelegateVoteState =
  | { kind: 'predicate-missing' }
  /** The wallet carries no voice. */
  | { kind: 'none' }
  | { kind: 'closed'; status: Exclude<WindowStatus, 'open'>; opensAt: bigint | null }
  | { kind: 'open'; closesAt: bigint; voices: DelegateVoice[]; plan: DelegateVote; hasSplit: boolean }

export type CastResult = { hash: Hex; casts: Array<{ owner: Address; amount: bigint }> }

export function useDelegateVote({
  questId,
  meta,
  terms,
  positionsKey,
}: {
  questId: Hex | undefined
  /** The quest atom's outgoing triples with the admins' positions: the schedule witnesses' candidates. */
  meta: ScheduleTriple[] | null | undefined
  /** Every term of the quest's entries, FOR and AGAINST: where the delegate's own split is read. */
  terms: Hex[]
  /** Changes when the delegate's own positions change, so the plan follows its vote. */
  positionsKey: string
}) {
  const { wallet, client, deployment, published, ready, runAccountOp, refresh } = useDelegationEnv()
  const { activeKey } = useDelegationManager()
  const queryClient = useQueryClient()
  const [lastCast, setLastCast] = useState<CastResult | null>(null)

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'delegate-vote', wallet ?? null, questId ?? null, positionsKey],
    queryFn: async (): Promise<DelegateVoteState> => {
      if (!wallet || !client || !questId || deployment.kind !== 'deployed') throw new Error('Connect a wallet first')
      const config = deployment.config
      const reads = await published()
      if (reads.kind === 'predicate-missing') return { kind: 'predicate-missing' }
      const carried = (await findCarried(reads.ctx, wallet)).flatMap((p) =>
        // its own link to its manager and its own voice are not carried
        p.usable && !p.link && !isAddressEqual(p.owner, wallet) ? [{ chain: p.chain, owner: p.owner }] : [],
      )
      if (carried.length === 0) return { kind: 'none' }

      const candidates = scheduleWitnessCandidates(meta, { admins: QUEST_ADMINS, startsOn: META.startsOn, endsOn: META.endsOn })
      const [window, block] = await Promise.all([
        readDelegationWindow(client, { config, questId, candidates }),
        client.getBlock(),
      ])
      const now = block.timestamp
      const status = windowStatus(window, now)
      if (status !== 'open' || window.kind !== 'scheduled') {
        return { kind: 'closed', status: status === 'open' ? 'unscheduled' : status, opensAt: window.kind === 'scheduled' ? window.opensAt : null }
      }

      const { defaultCurveId: curveId } = await client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: 'getBondingCurveConfig',
      })
      const own = await readOwnSplit(client, { multivault: config.multivault, wallet, curveId, terms })
      const witness = own.length > 0 ? await readEntryWitness(client, { multivault: config.multivault, termIds: own.map((l) => l.termId) }) : null
      const entryOf = witness?.kind === 'ok' ? witness.entryOf : () => undefined
      const deposits = own.filter((line) => entryOf(line.termId))
      const plan = await planDelegateVote(client, {
        config,
        wallet,
        slippageBps: DEFAULT_SLIPPAGE_BPS,
        deposits,
        questId,
        entryOf,
        window,
        now,
        carried,
      })

      const budgets = await Promise.all(carried.map((c) => client.getBalance({ address: c.chain[c.chain.length - 1].delegator })))
      const voices = carried.flatMap((c, i): DelegateVoice[] => {
        const hash = getDelegationHashOffchain(c.chain[0])
        const base = { hash, owner: c.owner, cap: chainCap(c.chain, config) ?? 0n, budget: budgets[i] }
        const cast = plan.casts.find((p) => getDelegationHashOffchain(p.chain[0]).toLowerCase() === hash.toLowerCase())
        if (cast) {
          const dropped = plan.dropped.filter((d) => isAddressEqual(d.owner, c.owner))
          return [{ ...base, outcome: { kind: 'cast', deposits: cast.deposits, scaled: cast.scaled, dropped } }]
        }
        const skipped = plan.notCast.find((n) => n.delegationHash.toLowerCase() === hash.toLowerCase())
        if (!skipped) return []
        if (skipped.reason === 'below-minimum') {
          return [{ ...base, outcome: { kind: 'skipped', reason: 'below-minimum', minDeposit: skipped.minDeposit } }]
        }
        const { reason } = skipped
        return isShown(reason) ? [{ ...base, outcome: { kind: 'skipped', reason } }] : []
      })
      if (voices.length === 0) return { kind: 'none' }
      return { kind: 'open', closesAt: window.closesAt, voices, plan, hasSplit: deposits.length > 0 }
    },
    enabled: !!wallet && !!client && !!questId && deployment.kind === 'deployed',
    ...DELEGATION_QUERY,
  })

  /**
   * One `redeemDelegations` for every usable voice, simulated first: a revert
   * names its cause. The delegation manager runs it through its own operation:
   * this browser's key signs it when registered, else the wallet does; the
   * wallet sends it. A manager with no code yet is created by that operation.
   */
  const cast = useCallback(async () => {
    const state = query.data
    if (state?.kind !== 'open' || !state.plan.call) throw new Error('No voice to cast right now.')
    const { wallet: delegate, client: c } = await ready()
    const account = await deriveDelegationManager(DELEGATION_CHAIN_ID, delegate)
    const manager = account.address
    const code = await c.getCode({ address: manager })
    const deployed = !!code && code !== '0x'
    const check = await preflightCall(c, manager, state.plan.call)
    if (!check.ok) throw new Error(check.message)
    const hash = await runAccountOp(
      await buildManagerCallUserOp(c, {
        chainId: DELEGATION_CHAIN_ID,
        manager,
        call: state.plan.call,
        voices: state.plan.casts.length,
        // a delegate who never set its manager up: the vote creates it
        ...(deployed ? {} : { deploy: account }),
      }),
      undefined,
      // a key is a signer only once the manager exists and holds it
      deployed ? activeKey : null,
    )
    setLastCast({ hash, casts: state.plan.casts.map((c) => ({ owner: c.owner, amount: stakeOf(c.deposits) })) })
    await refreshAfterTx(queryClient, [hash])
    await refresh()
  }, [query.data, ready, runAccountOp, activeKey, queryClient, refresh])

  return { data: query.data, isLoading: query.isLoading, error: query.error, cast, lastCast }
}
