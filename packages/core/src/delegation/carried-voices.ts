import {
  getAddress,
  isAddressEqual,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { delegationTerms, expiryOf } from "./delegations";
import {
  findCarried,
  findCarriedThroughManager,
  type ManagerPublishedDelegation,
  type PublishedContext,
  type PublishedDelegation,
} from "./published-delegations";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import type { LiveRelay, RelayableVoice } from "./relay-plan";
import type { SignedDelegation } from "./signing";
import { chainCap } from "./vote";

/**
 * The voices a wallet carries and the relays it signed (spec/plan/profile.md
 * "Decided" 6 and 8, ADR 0017): what "Voices I carry" shows, and what passing
 * them on to the wallet's delegates plans from.
 */

export type CarriedVoice = RelayableVoice & {
  /** What the owner's voting account holds now. */
  budget: bigint;
  /** The delegation the wallet received: the parent of its relays. */
  leaf: SignedDelegation;
};

/** A relay the wallet signed, live, with the signed delegation its revocation needs. */
export type SignedRelay = LiveRelay & {
  relay: SignedDelegation;
  /** Its published claim: the Quest publisher withdraws from it once the relay is revoked (ADR 0027). */
  tripleId?: Hex;
};

/**
 * Every voice published to `wallet` that verifies on chain and has not
 * expired at `now` (unix seconds), its own voice excluded; with its owner,
 * the narrowest domain (the leaf's), the lowest cap of its chain, the budget
 * left on the owner's voting account and every wallet of its chain.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `readCarriedVoicesThroughManager`.
 */
export async function readCarriedVoices(
  ctx: PublishedContext,
  client: Pick<PublicClient, "getBalance">,
  wallet: Address,
  now: bigint,
): Promise<CarriedVoice[]> {
  const carried = await findCarried(ctx, wallet);
  const voices = carried.flatMap((p) => {
    if (!p.usable || isAddressEqual(p.owner, wallet)) return [];
    // TimestampEnforcer: valid while now < before
    if (
      p.chain.some((link) => {
        const before = expiryOf(link);
        return before !== null && now >= before;
      })
    )
      return [];
    const leaf = p.chain[0];
    const terms = delegationTerms(leaf, ctx.config);
    const cap = chainCap(p.chain, ctx.config);
    if (!terms || cap === null) return [];
    // root to leaf: the owner, then each link's delegate
    const chain = [
      p.owner,
      ...p.chain.map((link) => getAddress(link.delegate)).reverse(),
    ];
    return [
      {
        leaf,
        root: p.chain[p.chain.length - 1],
        owner: p.owner,
        chain,
        domainId: terms.domainId,
        cap,
      },
    ];
  });
  const budgets = await Promise.all(
    voices.map((v) => client.getBalance({ address: v.root.delegator })),
  );
  return voices.map((v, i) => ({
    hash: v.leaf.hash,
    owner: v.owner,
    chain: v.chain,
    domainId: v.domainId,
    cap: v.cap,
    budget: budgets[i],
    leaf: v.leaf,
  }));
}

/**
 * The relays `wallet` signed among what it published, each live: verified on chain, its whole chain included.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `liveRelaysThroughManager`.
 */
export function liveRelaysOf(
  published: readonly PublishedDelegation[],
  wallet: Address,
  config: QuestVoteEnforcerConfig,
): SignedRelay[] {
  const seen = new Set<string>();
  return published.flatMap((p) => {
    if (
      !p.usable ||
      p.chain.length < 2 ||
      !isAddressEqual(p.chain[0].delegator, wallet)
    )
      return [];
    const [relay, parent] = p.chain;
    const terms = delegationTerms(relay, config);
    if (!terms || seen.has(relay.hash.toLowerCase())) return [];
    seen.add(relay.hash.toLowerCase());
    return [
      {
        hash: relay.hash,
        parent: parent.hash,
        delegate: getAddress(relay.delegate),
        domainId: terms.domainId,
        cap: terms.capPerQuest,
        relay,
        tripleId: p.tripleId,
      },
    ];
  });
}

/**
 * The voices published to `wallet` through the delegation account (ADRs 0041,
 * 0047) that verify and have not expired at `now` (unix seconds), its own
 * voice excluded; keyed by wallet: `from` is the wallet that handed it on,
 * `chain` every wallet of its chain (no DA). The cap is the lowest of the
 * chain, the owner's manager link included; the budget is what the owner's
 * voting account holds now.
 */
export async function readCarriedVoicesThroughManager(
  ctx: PublishedContext,
  client: Pick<PublicClient, "getBalance">,
  wallet: Address,
  now: bigint,
): Promise<CarriedVoice[]> {
  const carried = await findCarriedThroughManager(ctx, wallet);
  const voices = carried.flatMap((p) => {
    if (!p.usable || isAddressEqual(p.owner, wallet)) return [];
    // TimestampEnforcer: valid while now < before
    if (
      p.chain.some((link) => {
        const before = expiryOf(link);
        return before !== null && now >= before;
      })
    )
      return [];
    const leaf = p.chain[0];
    const terms = delegationTerms(leaf, ctx.config);
    const cap = chainCap(p.chain, ctx.config);
    if (!terms || cap === null) return [];
    return [
      {
        p,
        leaf,
        root: p.chain[p.chain.length - 1],
        domainId: terms.domainId,
        cap,
      },
    ];
  });
  // the root is the owner's manager link: its delegator is the owner's voting account
  const budgets = await Promise.all(
    voices.map((v) => client.getBalance({ address: v.root.delegator })),
  );
  return voices.map((v, i) => ({
    hash: v.leaf.hash,
    owner: v.p.owner,
    chain: v.p.wallets,
    domainId: v.domainId,
    cap: v.cap,
    budget: budgets[i],
    leaf: v.leaf,
  }));
}

/** The relays `wallet` signed through its DA, each live and verified, the next delegate named by its wallet. */
export function liveRelaysThroughManager(
  published: readonly ManagerPublishedDelegation[],
  wallet: Address,
  config: QuestVoteEnforcerConfig,
): SignedRelay[] {
  const seen = new Set<string>();
  return published.flatMap((p) => {
    if (!p.usable || p.kind !== "relay" || !isAddressEqual(p.from, wallet))
      return [];
    const [relay, parent] = p.chain;
    const terms = delegationTerms(relay, config);
    if (!terms || seen.has(relay.hash.toLowerCase())) return [];
    seen.add(relay.hash.toLowerCase());
    return [
      {
        hash: relay.hash,
        parent: parent.hash,
        delegate: p.delegate,
        domainId: terms.domainId,
        cap: terms.capPerQuest,
        relay,
        tripleId: p.tripleId,
      },
    ];
  });
}
