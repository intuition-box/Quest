import { getAddress, isAddressEqual, type Address, type Hex, type PublicClient } from 'viem'

import { delegationTerms, expiryOf } from './delegations'
import { findCarried, type PublishedContext, type PublishedDelegation } from './published-delegations'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import type { LiveRelay, RelayableVoice } from './relay-plan'
import type { SignedDelegation } from './signing'
import { chainCap } from './vote'

/**
 * The voices a wallet carries and the relays it signed (spec/plan/profile.md
 * "Decided" 6 and 8, ADR 0017): what "Voices I carry" shows, and what passing
 * them on to the wallet's delegates plans from.
 */

export type CarriedVoice = RelayableVoice & {
  /** The wallet that handed it on: the owner's for a delegation, the carrier's for a relay. */
  from: Address
  relay: boolean
  /** What the owner's voting account holds now. */
  budget: bigint
  /** The delegation the wallet received: the parent of its relays. */
  leaf: SignedDelegation
}

/** A relay the wallet signed, live, with the signed delegation its revocation needs. */
export type SignedRelay = LiveRelay & {
  relay: SignedDelegation
  /** Its published claim: the Quest publisher withdraws from it once the relay is revoked (ADR 0027). */
  tripleId?: Hex
}

/**
 * Every voice published to `wallet` that verifies on chain and has not
 * expired at `now` (unix seconds), its own voice excluded; with its owner,
 * the narrowest domain (the leaf's), the lowest cap of its chain, the budget
 * left on the owner's voting account and every wallet of its chain.
 */
export async function readCarriedVoices(
  ctx: PublishedContext,
  client: Pick<PublicClient, 'getBalance'>,
  wallet: Address,
  now: bigint,
): Promise<CarriedVoice[]> {
  const carried = await findCarried(ctx, wallet)
  const voices = carried.flatMap((p) => {
    // its own link to its manager and its own voice are not carried
    if (!p.usable || p.link || isAddressEqual(p.owner, wallet)) return []
    // TimestampEnforcer: valid while now < before
    if (p.chain.some((link) => { const before = expiryOf(link); return before !== null && now >= before })) return []
    const leaf = p.chain[0]
    const terms = delegationTerms(leaf, ctx.config)
    const cap = chainCap(p.chain, ctx.config)
    if (!terms || cap === null) return []
    // root to leaf, as wallets; a delegation is two links (the owner's manager link, then the delegation)
    const from = p.wallets[p.wallets.length - 2] ?? p.owner
    return [{ leaf, root: p.chain[p.chain.length - 1], owner: p.owner, chain: p.wallets, from, relay: p.chain.length > 2, domainId: terms.domainId, cap }]
  })
  const budgets = await Promise.all(voices.map((v) => client.getBalance({ address: v.root.delegator })))
  return voices.map((v, i) => ({
    hash: v.leaf.hash,
    owner: v.owner,
    chain: v.chain,
    from: getAddress(v.from),
    relay: v.relay,
    domainId: v.domainId,
    cap: v.cap,
    budget: budgets[i],
    leaf: v.leaf,
  }))
}

/**
 * The relays the wallet signed among what it published, each live: verified
 * on chain, its whole chain included. `manager` is the wallet's delegation
 * manager, the delegator of its relays.
 */
export function liveRelaysOf(
  published: readonly PublishedDelegation[],
  manager: Address,
  config: QuestVoteEnforcerConfig,
): SignedRelay[] {
  const seen = new Set<string>()
  return published.flatMap((p) => {
    // a relay stands on a delegation, which stands on its owner's manager link: three links at least
    if (!p.usable || p.chain.length < 3 || !isAddressEqual(p.chain[0].delegator, manager)) return []
    const [relay, parent] = p.chain
    const terms = delegationTerms(relay, config)
    if (!terms || seen.has(relay.hash.toLowerCase())) return []
    seen.add(relay.hash.toLowerCase())
    return [
      { hash: relay.hash, parent: parent.hash, delegate: getAddress(p.delegate), domainId: terms.domainId, cap: terms.capPerQuest, relay, tripleId: p.tripleId },
    ]
  })
}
