import { useCallback } from 'react'

import { liveRelaysOf, type CarriedVoice, type SignedRelay } from '@lib/delegation/carried-voices'
import { findCycle } from '@lib/delegation/cycles'
import { planDelegateChanges, type CurrentDelegation, type DelegateRow } from '@lib/delegation/delegate-split'
import { buildDelegation, buildRelay, delegationTerms } from '@lib/delegation/delegations'
import { preparePublication } from '@lib/delegation/publication'
import { delegationEdges, listPublishedBy, type PublishedContext, type PublishedDelegation } from '@lib/delegation/published-delegations'
import { currentShares, planRelayChanges, planSave, type RelayChanges, type RelayToSign } from '@lib/delegation/relay-plan'
import { buildRevocationUserOp, buildRevokeRelayCall, preflightRevocation } from '@lib/delegation/revocation'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
import { deriveVotingAccount, readVotingAccountState, setupStep } from '@lib/delegation/voting-account'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { INTUITION } from '@lib/intuition/network'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'
import type { Delegation } from '@metamask/smart-accounts-kit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getAddress, isAddressEqual, type Address, type Hex } from 'viem'

import { carriedVoicesQuery } from './useCarriedVoices'
import { DELEGATION_CHAIN_ID, DELEGATION_KEY, DELEGATION_QUERY, useDelegationEnv } from './useDelegationEnv'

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

export type GivenDelegation = CurrentDelegation & { delegation: SignedDelegation; relays: RelayLine[] }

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

/** The live relays of `parent`, published by its delegate, and theirs below them. */
async function relaysOf(ctx: PublishedContext, parent: SignedDelegation, depth: number): Promise<RelayLine[]> {
  if (depth >= RELAY_DEPTH) return []
  const published = await listPublishedBy(ctx, parent.delegate)
  const children = published.flatMap((p) =>
    p.usable && p.chain.length >= 2 && p.chain[1].hash.toLowerCase() === parent.hash.toLowerCase() ? [p.chain[0]] : [],
  )
  const lines = await Promise.all(
    children.map(async (relay) => {
      const terms = delegationTerms(relay, ctx.config)
      if (!terms) return []
      const line: RelayLine = {
        carrier: getAddress(relay.delegator),
        delegate: getAddress(relay.delegate),
        domainId: terms.domainId,
        cap: terms.capPerQuest,
      }
      return [line, ...(await relaysOf(ctx, relay, depth + 1))]
    }),
  )
  return lines.flat()
}

async function readGiven(ctx: PublishedContext, wallet: Address, published: PublishedDelegation[]): Promise<GivenDelegation[]> {
  const votingAccount = (await deriveVotingAccount(DELEGATION_CHAIN_ID, wallet)).address
  const seen = new Set<string>()
  const given: GivenDelegation[] = []
  for (const p of published) {
    // a delegation of this wallet's voice: one link, from its voting account; a revoked one fails verification
    if (!p.usable || p.chain.length !== 1 || !isAddressEqual(p.chain[0].delegator, votingAccount)) continue
    const delegation = p.chain[0]
    const terms = delegationTerms(delegation, ctx.config)
    if (!terms || seen.has(delegation.hash.toLowerCase())) continue
    seen.add(delegation.hash.toLowerCase())
    given.push({
      hash: delegation.hash,
      delegate: getAddress(delegation.delegate),
      domainId: terms.domainId,
      cap: terms.capPerQuest,
      delegation,
      relays: await relaysOf(ctx, delegation, 0),
    })
  }
  return given
}

export function useMyDelegations() {
  const { wallet, client, deployment, scanFrom, published, ready, send, runAccountOp, refresh } = useDelegationEnv()
  const queryClient = useQueryClient()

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
        relays: liveRelaysOf(mine, wallet, reads.ctx.config),
        voices,
      }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    ...DELEGATION_QUERY,
  })

  /** One user operation from the voting account disables every listed delegation (ADR 0012). */
  const revokeAll = useCallback(
    async (delegations: SignedDelegation[]) => {
      const { wallet: owner, client: c } = await ready()
      const votingAccount = (await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)).address
      const check = await preflightRevocation(c, { delegator: votingAccount, delegations })
      if (!check.ok) throw new Error(check.message)
      const userOperation = await buildRevocationUserOp(c, { chainId: DELEGATION_CHAIN_ID, votingAccount, delegations })
      return runAccountOp(userOperation)
    },
    [ready, runAccountOp],
  )

  const revoke = useCallback(
    async (given: GivenDelegation) => {
      await revokeAll([given.delegation])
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

  /** Signs one delegation or relay, then pins it and sends the transactions that publish it; returns their hashes. */
  const signAndPublish = useCallback(
    async (ctx: PublishedContext, unsigned: Delegation): Promise<Hex[]> => {
      const { client: c, walletClient } = await ready()
      const signed = await signDelegation(walletClient, unsigned, DELEGATION_CHAIN_ID)
      const publication = await preparePublication({
        client: c,
        pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
        multivault: ctx.config.multivault,
        predicateId: ctx.predicateId,
        publication: { chainId: DELEGATION_CHAIN_ID, delegation: signed },
      })
      if (publication.kind === 'pin-failed') {
        throw new Error(`The delegation to ${unsigned.delegate} is signed but could not be published: ${publication.reason}`)
      }
      const hashes: Hex[] = []
      for (const call of publication.calls) hashes.push((await send(call)).hash)
      return hashes
    },
    [ready, send],
  )

  /**
   * Revokes the wallet's changed relays, one `disableDelegation` transaction
   * each (the wallet is their delegator, ADR 0012), then signs and publishes
   * the new ones, each standing on the voice it passes on.
   */
  const applyRelays = useCallback(
    async (ctx: PublishedContext, voices: CarriedVoice[], revoke: SignedRelay[], sign: RelayToSign[]): Promise<Hex[]> => {
      const { wallet: carrier } = await ready()
      const hashes: Hex[] = []
      for (const { relay } of revoke) hashes.push((await send(buildRevokeRelayCall({ carrierWallet: carrier, relay }))).hash)
      for (const { parent, delegate, domainId, cap } of sign) {
        const voice = voices.find((v) => v.hash.toLowerCase() === parent.toLowerCase())
        if (!voice) throw new Error(`The voice ${parent} is no longer carried: reload the page.`)
        const unsigned = buildRelay({ config: ctx.config, parent: voice.leaf, carrierWallet: carrier, nextWallet: delegate, domainId, capPerQuest: cap })
        hashes.push(...(await signAndPublish(ctx, unsigned)))
      }
      return hashes
    },
    [ready, send, signAndPublish],
  )

  /**
   * Saves the edited delegates: refuses an invalid split, a delegation before
   * the budget is funded (spec/plan/voting-account.md "Decided" 1), one that
   * would close a cycle and a relay into its voice's chain (ADR 0017); then
   * revokes, signs and publishes the delegations, then the relays.
   */
  const save = useCallback(
    async ({ total, rows }: { total: bigint; rows: DelegateRow[] }) => {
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

      const hashes: Hex[] = []
      if (plan.revoke.length > 0) hashes.push(await revokeAll(plan.revoke.map((d) => d.delegation)))
      for (const { delegate, domainId, cap } of plan.sign) {
        const unsigned = buildDelegation({
          config: ctx.config,
          ownerVotingAccount: account.address,
          ownerWallet: owner,
          delegateWallet: delegate,
          domainId,
          capPerQuest: cap,
        })
        hashes.push(...(await signAndPublish(ctx, unsigned)))
      }
      hashes.push(...(await applyRelays(ctx, voices, plan.revokeRelays, plan.signRelays)))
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
      if (plan.kind === 'invalid') throw new Error(plan.reason)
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
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save,
    revoke,
    passOnPlan,
    passOn,
  }
}
