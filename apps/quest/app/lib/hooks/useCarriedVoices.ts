import { delegationTerms, expiryOf } from '@lib/delegation/delegations'
import { findCarried, type PublishedContext } from '@lib/delegation/published-delegations'
import { chainCap } from '@lib/delegation/vote'
import { useQuery } from '@tanstack/react-query'
import { getAddress, isAddressEqual, type Address, type Hex, type PublicClient } from 'viem'

import { DELEGATION_KEY, useDelegationEnv } from './useDelegationEnv'

/**
 * The voices the connected wallet carries (spec/plan/profile.md "Decided" 6):
 * every delegation and relay published to it that verifies on chain, with its
 * owner, domain, cap per quest and the budget left on the owner's voting
 * account. Read-only: receiving needs no signature. A revoked or expired one
 * is not shown (spec/plan/delegate-phase.md "Flow" 4).
 */

export type CarriedVoice = {
  hash: Hex
  owner: Address
  /** Who handed it on: the owner's voting account for a delegation, the carrier's wallet for a relay. */
  from: Address
  relay: boolean
  /** The narrowest domain of the chain: the leaf's. */
  domainId: Hex
  /** The lowest cap per quest of the chain's links. */
  cap: bigint
  /** What the owner's voting account holds now. */
  budget: bigint
}

export type CarriedVoices = { kind: 'predicate-missing'; label: string } | { kind: 'found'; voices: CarriedVoice[] }

async function readCarried(
  ctx: PublishedContext,
  client: Pick<PublicClient, 'getBalance'>,
  wallet: Address,
  now: bigint,
): Promise<CarriedVoice[]> {
  const carried = await findCarried(ctx, wallet)
  const voices = carried.flatMap((p) => {
    if (!p.usable || isAddressEqual(p.owner, wallet)) return []
    // TimestampEnforcer: valid while now < before
    if (p.chain.some((link) => { const before = expiryOf(link); return before !== null && now >= before })) return []
    const leaf = p.chain[0]
    const terms = delegationTerms(leaf, ctx.config)
    const cap = chainCap(p.chain, ctx.config)
    if (!terms || cap === null) return []
    return [{ leaf, root: p.chain[p.chain.length - 1], owner: p.owner, relay: p.chain.length > 1, domainId: terms.domainId, cap }]
  })
  const budgets = await Promise.all(voices.map((v) => client.getBalance({ address: v.root.delegator })))
  return voices.map((v, i) => ({
    hash: v.leaf.hash,
    owner: v.owner,
    from: getAddress(v.leaf.delegator),
    relay: v.relay,
    domainId: v.domainId,
    cap: v.cap,
    budget: budgets[i],
  }))
}

export function useCarriedVoices() {
  const { wallet, client, deployment, published } = useDelegationEnv()
  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'carried', wallet ?? null],
    queryFn: async (): Promise<CarriedVoices> => {
      if (!wallet || !client) throw new Error('Connect a wallet first')
      const reads = await published()
      if (reads.kind === 'predicate-missing') return reads
      const now = BigInt(Math.floor(Date.now() / 1000))
      return { kind: 'found', voices: await readCarried(reads.ctx, client, wallet, now) }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    staleTime: 30_000,
  })
  return { data: query.data, isLoading: query.isLoading, error: query.error }
}
