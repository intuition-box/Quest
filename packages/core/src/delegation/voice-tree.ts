import { isAddressEqual, type Address } from "viem";

/** What nesting needs of a carried voice: every wallet of its chain, the owner first and the carrying wallet last. */
type ChainedVoice = { chain: readonly Address[] };

/**
 * One wallet in "Voices I carry": the voices it gave the wallet itself, and
 * the wallets whose voices reach the wallet through it, one level per relay.
 */
export type VoiceNode<V extends ChainedVoice> = {
  address: Address;
  voices: V[];
  through: VoiceNode<V>[];
};

/**
 * Nests carried voices by the wallets they come through (PR #35 review, ADR
 * 0079): a direct voice is a top node; a relayed one sits under the carrier
 * that handed it on, under that carrier's own carrier, and so on. A carrier
 * with no voice of its own to the wallet still gets a node, holding only what
 * it relays. Order follows the first appearance of each wallet.
 */
export function nestVoices<V extends ChainedVoice>(
  voices: readonly V[],
): VoiceNode<V>[] {
  const top: VoiceNode<V>[] = [];
  for (const v of voices) {
    // from the wallet's side: the carrier that handed it on first, the owner last
    const path = v.chain.slice(0, -1).reverse();
    let level = top;
    let node: VoiceNode<V> | undefined;
    for (const address of path) {
      node = level.find((n) => isAddressEqual(n.address, address));
      if (!node) {
        node = { address, voices: [], through: [] };
        level.push(node);
      }
      level = node.through;
    }
    // every chain holds the owner and the carrying wallet, so the path is never empty
    node?.voices.push(v);
  }
  return top;
}
