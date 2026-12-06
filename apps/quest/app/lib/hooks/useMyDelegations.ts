import { useCallback } from 'react'

import { findCycle } from '@lib/delegation/cycles'
import { planDelegateChanges, type CurrentDelegation, type DelegateRow } from '@lib/delegation/delegate-split'
import { buildDelegation, delegationTerms } from '@lib/delegation/delegations'
import { preparePublication } from '@lib/delegation/publication'
import { delegationEdges, listPublishedBy, type PublishedContext } from '@lib/delegation/published-delegations'
import { buildRevocationUserOp, preflightRevocation } from '@lib/delegation/revocation'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
import { deriveVotingAccount, readVotingAccountState, setupStep } from '@lib/delegation/voting-account'
import { refreshAfterTx } from '@lib/intuition/indexer'
import { INTUITION } from '@lib/intuition/network'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getAddress, isAddressEqual, type Address, type Hex } from 'viem'

import { DELEGATION_CHAIN_ID, DELEGATION_KEY, useDelegationEnv } from './useDelegationEnv'

/**
 * The delegations the connected wallet gives (spec/plan/profile.md, ADRs
 * 0012, 0014, 0015): read from what it published on the graph, each verified
 * on chain, revoked ones left out; under each, the relays its delegate
 * published. Saving the edited delegates revokes the removed or changed ones
 * in one user operation, then signs and publishes each new one.
 */

/** A relay of a given voice, one line under its delegate: "relayed to C, quest 5, cap 2". */
export type RelayLine = { carrier: Address; delegate: Address; domainId: Hex; cap: bigint }

export type GivenDelegation = CurrentDelegation & { delegation: SignedDelegation; relays: RelayLine[] }

export type MyDelegations =
  | { kind: 'predicate-missing'; label: string }
  | { kind: 'found'; delegations: GivenDelegation[]; totalPerQuest: bigint }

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

async function readGiven(ctx: PublishedContext, wallet: Address): Promise<GivenDelegation[]> {
  const votingAccount = (await deriveVotingAccount(DELEGATION_CHAIN_ID, wallet)).address
  const published = await listPublishedBy(ctx, wallet)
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
  const { wallet, client, deployment, published, ready, send, runAccountOp, refresh } = useDelegationEnv()
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'given', wallet ?? null],
    queryFn: async (): Promise<MyDelegations> => {
      if (!wallet) throw new Error('Connect a wallet first')
      const reads = await published()
      if (reads.kind === 'predicate-missing') return reads
      const delegations = await readGiven(reads.ctx, wallet)
      return { kind: 'found', delegations, totalPerQuest: delegations.reduce((sum, d) => sum + d.cap, 0n) }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    staleTime: 30_000,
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

  /**
   * Saves the edited delegates: refuses an invalid split, a delegation before
   * the budget is funded (spec/plan/voting-account.md "Decided" 1) and one
   * that would close a cycle; then revokes, signs and publishes.
   */
  const save = useCallback(
    async ({ total, rows }: { total: bigint; rows: DelegateRow[] }) => {
      const current = query.data?.kind === 'found' ? query.data.delegations : []
      const plan = planDelegateChanges({ total, rows, current })
      if (plan.kind === 'invalid') throw new Error(plan.reason)
      if (plan.sign.length === 0 && plan.revoke.length === 0) throw new Error('Nothing changed.')
      const reads = await published()
      if (reads.kind === 'predicate-missing') {
        throw new Error(`No “${reads.label}” predicate on this network: delegations cannot be published yet.`)
      }
      const { ctx } = reads
      const { wallet: owner, client: c, walletClient } = await ready()
      const account = await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)

      if (plan.sign.length > 0) {
        const state = await readVotingAccountState(c, { wallet: owner, votingAccount: account.address, multivault: INTUITION.multivault })
        if (setupStep(state) !== 'ready') throw new Error('Set up and fund your voting account before you sign a delegation.')
        const edges = await delegationEdges(ctx)
        for (const { delegate } of plan.sign) {
          const cycle = findCycle(edges, { from: owner, to: delegate })
          if (cycle.cycle) throw new Error(`This delegation would close a loop: ${cycle.path.join(' → ')}.`)
        }
      }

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
        const signed = await signDelegation(walletClient, unsigned, DELEGATION_CHAIN_ID)
        const publication = await preparePublication({
          client: c,
          pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
          multivault: ctx.config.multivault,
          predicateId: ctx.predicateId,
          publication: { chainId: DELEGATION_CHAIN_ID, delegation: signed },
        })
        if (publication.kind === 'pin-failed') {
          throw new Error(`The delegation to ${delegate} is signed but could not be published: ${publication.reason}`)
        }
        for (const call of publication.calls) hashes.push((await send(call)).hash)
      }
      await refreshAfterTx(queryClient, hashes)
      await refresh()
    },
    [query.data, published, ready, revokeAll, send, queryClient, refresh],
  )

  return {
    /** The domain "every quest": the collection the enforcer was deployed with. */
    collectionId: deployment.kind === 'deployed' ? deployment.config.collectionId : null,
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save,
    revoke,
  }
}
