import { getAddress, isAddress, isHex, type Address, type Hex } from 'viem'
import { z } from 'zod'

import type { SignedDelegation } from './self-delegation'

/**
 * Signed self-delegations live in the browser's localStorage, never in code
 * (delegation rules). A wallet holds one per voice it redeems: its own, and
 * later one leaf per carried voice (ADR 0022), so the key names the chain, the
 * redeeming wallet and the voice owner. The account address needs no storage:
 * it is derived from the wallet (ADR 0011).
 */

/** The subset of `Storage` this module uses; `window.localStorage` fits it. */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const hex = z.custom<Hex>((v) => typeof v === 'string' && isHex(v))
const address = z.custom<Address>((v) => typeof v === 'string' && isAddress(v))

const storedDelegation = z.object({
  delegate: address,
  delegator: address,
  authority: hex,
  caveats: z.array(z.object({ enforcer: address, terms: hex, args: hex })),
  salt: hex,
  signature: hex,
  hash: hex,
})

/**
 * Which self-delegation: `redeemer` is the wallet that signs and redeems it,
 * `owner` the wallet whose voice it carries (the redeemer itself for its own).
 */
export type SelfDelegationKey = { chainId: number; redeemer: Address; owner: Address }

const keyOf = ({ chainId, redeemer, owner }: SelfDelegationKey) =>
  `quest:self-delegation:${chainId}:${redeemer.toLowerCase()}:${owner.toLowerCase()}`

export function saveSelfDelegation(store: KeyValueStore, key: SelfDelegationKey, delegation: SignedDelegation): void {
  store.setItem(keyOf(key), JSON.stringify(delegation))
}

/** The stored self-delegation, or null when absent, corrupt or not delegated to the redeemer. */
export function loadSelfDelegation(store: KeyValueStore, key: SelfDelegationKey): SignedDelegation | null {
  const raw = store.getItem(keyOf(key))
  if (!raw) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = storedDelegation.safeParse(json)
  if (!parsed.success) return null
  if (getAddress(parsed.data.delegate) !== getAddress(key.redeemer)) return null
  return parsed.data
}

export function clearSelfDelegation(store: KeyValueStore, key: SelfDelegationKey): void {
  store.removeItem(keyOf(key))
}
