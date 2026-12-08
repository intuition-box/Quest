import { useCallback } from 'react'

import { liveRelaysOf, type CarriedVoice, type SignedRelay } from '@lib/delegation/carried-voices'
import { findCycle } from '@lib/delegation/cycles'
import { planDelegateChanges, type CurrentDelegation, type DelegateRow } from '@lib/delegation/delegate-split'
import { signDelegationWithKey } from '@lib/delegation/browser-key'
import { buildManagerDelegation, managerOf } from '@lib/delegation/delegation-manager'
import { buildRelay, delegationTerms } from '@lib/delegation/delegations'
import { delegationEdges, listPublishedBy, type PublishedContext, type PublishedDelegation } from '@lib/delegation/published-delegations'
import { currentShares, planRelayChanges, planSave, skippedLine, type RelayChanges, type RelayToSign } from '@lib/delegation/relay-plan'
import { buildRevocationUserOp, preflightRevocation } from '@lib/delegation/revocation'
import type { SaveProgress, SaveStepId } from '@lib/delegation/save-steps'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
import { deriveVotingAccount, readVotingAccountState, setupStep } from '@lib/delegation/voting-account'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { INTUITION } from '@lib/intuition/network'
import type { Delegation } from '@metamask/smart-accounts-kit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getAddress, isAddressEqual, type Address, type Hex } from 'viem'

import { carriedVoicesQuery } from './useCarriedVoices'
import { DELEGATION_CHAIN_ID, DELEGATION_KEY, DELEGATION_QUERY, useDelegationEnv } from './useDelegationEnv'
import { readManagerLink, useDelegationManager } from './useDelegationManager'
import { txProgress, usePublishDelegation, type StepReport } from './usePublishDelegation'

const MANAGER_FIRST = 'Create your delegation manager and link your voting account to it before you sign a delegation.'

const reporter = (onProgress: SaveProgress | undefined, id: SaveStepId): StepReport | undefined =>
  onProgress && ((event) => onProgress(id, event))

/** After a revocation: the Quest publisher withdraws its position from these claims. Best effort. */
function unpublish(tripleIds: Array<Hex | undefined>) {
  const ids = tripleIds.filter((id): id is Hex => !!id)
  if (ids.length === 0) return
  void fetch('/resources/unpublish-delegations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tripleIds: ids }),
  }).catch(() => undefined)
}

/**
 * The delegations the connected wallet gives (spec/plan/profile.md, ADRs
 * 0012, 0014, 0015): read from what it published on the graph, each verified
 * on chain, revoked ones left out; under each, the relays its delegate
 * published. Saving the edited delegates revokes the removed or changed ones
 * in one user operation, then signs and publishes each new one; and passes on
 * every voice the wallet carries, one relay per delegate at the same split
 * (ADR 0017): changed relays revoked from the wallet, new ones signed and
 * published.
 */

/** A relay of a given voice, one line under its delegate: "relayed to C, quest 5, cap 2". */
export type RelayLine = { carrier: Address; delegate: Address; domainId: Hex; cap: bigint }

export type GivenDelegation = CurrentDelegation & {
  delegation: SignedDelegation
  relays: RelayLine[]
  /** Its published claim: the Quest publisher withdraws from it once revoked (ADR 0027). */
  tripleId: Hex
}

export type MyDelegations =
  | { kind: 'predicate-missing'; label: string }
  | {
      kind: 'found'
      delegations: GivenDelegation[]
      totalPerQuest: bigint
      /** The relays the wallet signed, live: how it passed on the voices it carries. */
      relays: SignedRelay[]
      /** The voices the wallet carries, to pass on. */
      voices: CarriedVoice[]
    }

/** Relay levels read under a delegate; the chain verification allows 8 links in all. */
const RELAY_DEPTH = 3

/** The live relays of `parent`, published by its delegate (the wallet `carrier`), and theirs below them. */
async function relaysOf(ctx: PublishedContext, parent: SignedDelegation, carrier: Address, depth: number): Promise<RelayLine[]> {
  if (depth >= RELAY_DEPTH) return []
  const published = await listPublishedBy(ctx, carrier)
  const children = published.flatMap((p) =>
    p.usable && !p.link && p.chain.length >= 3 && p.chain[1].hash.toLowerCase() === parent.hash.toLowerCase() ? [{ relay: p.chain[0], to: p.delegate }] : [],
  )
  const lines = await Promise.all(
    children.map(async ({ relay, to }) => {
      const terms = delegationTerms(relay, ctx.config)
      if (!terms) return []
      const line: RelayLine = { carrier: getAddress(carrier), delegate: getAddress(to), domainId: terms.domainId, cap: terms.capPerQuest }
      return [line, ...(await relaysOf(ctx, relay, to, depth + 1))]
    }),
  )
  return lines.flat()
}

async function readGiven(ctx: PublishedContext, wallet: Address, published: PublishedDelegation[]): Promise<GivenDelegation[]> {
  const manager = await managerOf(DELEGATION_CHAIN_ID, wallet)
  const seen = new Set<string>()
  const given: GivenDelegation[] = []
  for (const p of published) {
    // a delegation of this wallet's voice: from its manager, standing on its manager link; a revoked one fails verification
    if (!p.usable || p.link || p.chain.length !== 2 || !isAddressEqual(p.chain[0].delegator, manager)) continue
    const delegation = p.chain[0]
    const terms = delegationTerms(delegation, ctx.config)
    if (!terms || seen.has(delegation.hash.toLowerCase())) continue
    seen.add(delegation.hash.toLowerCase())
    given.push({
      hash: delegation.hash,
      delegate: getAddress(p.delegate),
      domainId: terms.domainId,
      cap: terms.capPerQuest,
      delegation,
      tripleId: p.tripleId,
      relays: await relaysOf(ctx, delegation, p.delegate, 0),
    })
  }
  return given
}

export function useMyDelegations() {
  const { wallet, client, deployment, scanFrom, published, ready, send, runAccountOp, refresh } = useDelegationEnv()
  const queryClient = useQueryClient()
  // this browser's key signs for the wallet's delegation manager when registered
  const { activeKey, state: managerState } = useDelegationManager()
  const publish = usePublishDelegation()

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'given', wallet ?? null],
    queryFn: async (): Promise<MyDelegations> => {
      if (!wallet) throw new Error('Connect a wallet first')
      const reads = await published()
      if (reads.kind === 'predicate-missing') return reads
      // the carried voices come from "Voices I carry"'s own query: one read for both sections
      const [mine, carried] = await Promise.all([
        listPublishedBy(reads.ctx, wallet),
        queryClient.fetchQuery(carriedVoicesQuery({ wallet, client, published })),
      ])
      const voices = carried.kind === 'found' ? carried.voices : []
      const delegations = await readGiven(reads.ctx, wallet, mine)
      return {
        kind: 'found',
        delegations,
        totalPerQuest: delegations.reduce((sum, d) => sum + d.cap, 0n),
        relays: liveRelaysOf(mine, await managerOf(DELEGATION_CHAIN_ID, wallet), reads.ctx.config),
        voices,
      }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    ...DELEGATION_QUERY,
  })

  /** One user operation from the wallet's delegation manager disables every listed delegation or relay: it is their delegator. */
  const revokeAll = useCallback(
    async (delegations: SignedDelegation[], report?: StepReport) => {
      const { wallet: owner, client: c } = await ready()
      const manager = await managerOf(DELEGATION_CHAIN_ID, owner)
      const check = await preflightRevocation(c, { delegator: manager, delegations })
      if (!check.ok) throw new Error(check.message)
      const userOperation = await buildRevocationUserOp(c, { chainId: DELEGATION_CHAIN_ID, votingAccount: manager, delegations })
      if (activeKey) report?.({ phase: 'signature', by: 'browser' })
      return runAccountOp(
        userOperation,
        { signature: () => report?.({ phase: 'signature' }), ...txProgress(report, 'handle-ops') },
        activeKey,
      )
    },
    [ready, runAccountOp, activeKey],
  )

  const revoke = useCallback(
    async (given: GivenDelegation) => {
      await revokeAll([given.delegation])
      unpublish([given.tripleId])
      await refresh()
    },
    [revokeAll, refresh],
  )

  /** The predicate's context, or a refusal naming why nothing can be published. */
  const publishable = useCallback(async () => {
    const reads = await published()
    if (reads.kind === 'predicate-missing') {
      throw new Error(`No “${reads.label}” predicate on this network: delegations cannot be published yet.`)
    }
    return reads.ctx
  }, [published])

  /**
   * Signs one delegation or relay as the wallet's delegation manager (this
   * browser's key when registered, else the wallet, the manager's owner), then
   * has it published. Returns the transactions' hashes.
   */
  const signAndPublish = useCallback(
    async (ctx: PublishedContext, unsigned: Delegation, delegateWallet: Address, report?: StepReport): Promise<Hex[]> => {
      const { wallet: owner, client: c, walletClient } = await ready()
      // an account without code cannot sign: the framework would check the signature against its bare address
      const code = await c.getCode({ address: unsigned.delegator })
      if (!code || code === '0x') throw new Error(MANAGER_FIRST)
      report?.({ phase: 'signature', ...(activeKey ? { by: 'browser' as const } : {}) })
      const signed = activeKey
        ? await signDelegationWithKey(activeKey, unsigned, DELEGATION_CHAIN_ID)
        : await signDelegation(walletClient, unsigned, DELEGATION_CHAIN_ID)
      return publish(ctx, { chainId: DELEGATION_CHAIN_ID, delegation: signed, delegatorWallet: owner, delegateWallet }, report)
    },
    [ready, publish, activeKey],
  )

  /**
   * Revokes the wallet's changed relays, one operation of its delegation
   * manager each (the manager is their delegator), then signs and publishes
   * the new ones, each standing on the voice it passes on.
   */
  const applyRelays = useCallback(
    async (
      ctx: PublishedContext,
      voices: CarriedVoice[],
      revoke: SignedRelay[],
      sign: RelayToSign[],
      onProgress?: SaveProgress,
    ): Promise<Hex[]> => {
      const { wallet: carrier } = await ready()
      const hashes: Hex[] = []
      for (const [i, { relay }] of revoke.entries()) {
        const report = reporter(onProgress, `revoke-relay:${i}`)
        hashes.push(await revokeAll([relay], report))
        unpublish([revoke[i].tripleId])
        report?.({ phase: 'done' })
      }
      for (const [i, { parent, delegate, domainId, cap }] of sign.entries()) {
        const report = reporter(onProgress, `relay:${i}`)
        const voice = voices.find((v) => v.hash.toLowerCase() === parent.toLowerCase())
        if (!voice) throw new Error(`The voice ${parent} is no longer carried: reload the page.`)
        // a relay goes from this wallet's manager to the next delegate's
        const [mine, next] = await Promise.all([managerOf(DELEGATION_CHAIN_ID, carrier), managerOf(DELEGATION_CHAIN_ID, delegate)])
        const unsigned = buildRelay({ config: ctx.config, parent: voice.leaf, carrierWallet: mine, nextWallet: next, domainId, capPerQuest: cap })
        hashes.push(...(await signAndPublish(ctx, unsigned, delegate, report)))
        report?.({ phase: 'done' })
      }
      return hashes
    },
    [ready, revokeAll, signAndPublish],
  )

  /**
   * Saves the edited delegates: refuses an invalid split, a delegation before
   * the budget is funded (spec/plan/voting-account.md "Decided" 1), one that
   * would close a cycle (ADR 0017); then
   * revokes, signs and publishes the delegations, then the relays.
   */
  const save = useCallback(
    async (
      { total, rows }: { total: bigint; rows: DelegateRow[] },
      /** Progress per step, ids as `saveSteps` names them (the profile's live panel). */
      onProgress?: SaveProgress,
    ) => {
      const found = query.data?.kind === 'found' ? query.data : null
      const current = found?.delegations ?? []
      const own = planDelegateChanges({ total, rows, current })
      if (own.kind === 'invalid') throw new Error(own.reason)
      const ctx = await publishable()
      const { wallet: owner, client: c } = await ready()
      const account = await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)

      if (own.sign.length > 0) {
        if (scanFrom === null) throw new Error('QuestVoteEnforcer is not deployed on this network')
        const state = await readVotingAccountState(c, {
          wallet: owner,
          votingAccount: account.address,
          multivault: INTUITION.multivault,
          fromBlock: scanFrom,
        })
        if (setupStep(state) !== 'ready') throw new Error('Set up and fund your voting account before you sign a delegation.')
        const edges = await delegationEdges(ctx)
        for (const { delegate } of own.sign) {
          const cycle = findCycle(edges, { from: owner, to: delegate })
          if (cycle.cycle) throw new Error(`This delegation would close a loop: ${cycle.path.join(' → ')}.`)
        }
      }
      const voices = found?.voices ?? []
      const plan = planSave({ total, rows, current, voices, relays: found?.relays ?? [] })
      if (plan.kind === 'invalid') throw new Error(plan.reason)
      if (plan.signatures === 0 && plan.transactions === 0) throw new Error('Nothing changed.')

      // read now, not from the hook's cache: the link may have been signed a moment ago
      const link = plan.sign.length > 0 ? await readManagerLink(ctx, owner) : null
      if (plan.sign.length > 0 && !link) throw new Error(MANAGER_FIRST)

      const hashes: Hex[] = []
      if (plan.revoke.length > 0) {
        const report = reporter(onProgress, 'revoke')
        hashes.push(await revokeAll(plan.revoke.map((d) => d.delegation), report))
        unpublish(plan.revoke.map((d) => d.tripleId))
        report?.({ phase: 'done' })
      }
      for (const [i, { delegate, domainId, cap }] of plan.sign.entries()) {
        const report = reporter(onProgress, `sign:${i}`)
        if (!link) throw new Error(MANAGER_FIRST)
        // the delegation names the delegate's manager, which exists or not yet: its address is derived from the wallet
        const unsigned = buildManagerDelegation({
          config: ctx.config,
          link,
          ownerWallet: owner,
          delegateManager: await managerOf(DELEGATION_CHAIN_ID, delegate),
          domainId,
          capPerQuest: cap,
        })
        hashes.push(...(await signAndPublish(ctx, unsigned, delegate, report)))
        report?.({ phase: 'done' })
      }
      hashes.push(...(await applyRelays(ctx, voices, plan.revokeRelays, plan.signRelays, onProgress)))
      await refreshAfterTx(queryClient, hashes)
      await refresh()
    },
    [query.data, publishable, ready, scanFrom, revokeAll, signAndPublish, applyRelays, queryClient, refresh],
  )

  /**
   * What "Pass on to my delegates" does for the carried voice `hash` (ADR
   * 0017): its relays at the current shares, as `planRelayChanges` plans them;
   * null without a delegate or when the voice is not carried.
   */
  const passOnPlan = useCallback(
    (hash: Hex): RelayChanges<SignedRelay> | null => {
      if (query.data?.kind !== 'found' || query.data.delegations.length === 0) return null
      const voice = query.data.voices.find((v) => v.hash.toLowerCase() === hash.toLowerCase())
      if (!voice) return null
      return planRelayChanges({ voices: [voice], shares: currentShares(query.data.delegations), live: query.data.relays })
    },
    [query.data],
  )

  /** Passes the carried voice `hash` on to the wallet's delegates: one signature per missing relay. */
  const passOn = useCallback(
    async (hash: Hex) => {
      const plan = passOnPlan(hash)
      if (!plan) throw new Error('You have no delegate to pass it on to.')
      if (plan.skipped.length > 0) throw new Error(skippedLine(plan.skipped[0]))
      const ctx = await publishable()
      const voices = query.data?.kind === 'found' ? query.data.voices : []
      const hashes = await applyRelays(ctx, voices, plan.revoke, plan.sign)
      await refreshAfterTx(queryClient, hashes)
      await refresh()
    },
    [passOnPlan, publishable, query.data, applyRelays, queryClient, refresh],
  )

  return {
    /** The domain "every quest": the collection the enforcer was deployed with. */
    collectionId: deployment.kind === 'deployed' ? deployment.config.collectionId : null,
    /** A Quest publisher shares new delegations: they ask for a signature only (ADR 0027). */
    publisher: deployment.kind === 'deployed' ? deployment.publisher : null,
    /** This browser signs for the wallet's delegation manager: delegations, relays and revocations ask for no signature. */
    browserKey: !!activeKey,
    /** The delegation manager is deployed and linked to the voting account: delegations can be given. */
    managerReady: !!managerState?.deployed && !!managerState.link,
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save,
    revoke,
    passOnPlan,
    passOn,
  }
}
