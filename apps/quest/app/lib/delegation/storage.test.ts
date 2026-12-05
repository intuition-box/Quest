// @vitest-environment node
import type { Address } from 'viem'
import { beforeEach, describe, expect, it } from 'vitest'

import { buildSelfDelegation, type SignedDelegation } from './self-delegation'
import { clearSelfDelegation, loadSelfDelegation, saveSelfDelegation, type KeyValueStore } from './storage'

const WALLET: Address = '0x1111111111111111111111111111111111111111'
const OTHER_OWNER: Address = '0x2222222222222222222222222222222222222222'
const VA: Address = '0x3333333333333333333333333333333333333333'
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'

const sign = (salt: `0x${string}`): SignedDelegation => ({
  ...buildSelfDelegation({ chainId: 13579, votingAccount: VA, wallet: WALLET, multivault: MULTIVAULT }),
  salt,
  signature: `0x${'11'.repeat(65)}`,
  hash: `0x${salt.slice(2).padEnd(64, '0')}`,
})
const own = sign('0x01')
/** A leaf: the same redeeming wallet, carrying another owner's voice (ADR 0022). */
const leaf = sign('0x02')

/** The wallet's own voice: redeemer and owner are the same wallet. */
const ownKey = { chainId: 13579, redeemer: WALLET, owner: WALLET }
const leafKey = { chainId: 13579, redeemer: WALLET, owner: OTHER_OWNER }

/** In-memory stand-in for window.localStorage. */
function memoryStore(): KeyValueStore & { dump: Map<string, string> } {
  const dump = new Map<string, string>()
  return {
    dump,
    getItem: (k) => dump.get(k) ?? null,
    setItem: (k, v) => void dump.set(k, v),
    removeItem: (k) => void dump.delete(k),
  }
}

describe('self-delegation storage', () => {
  let store: ReturnType<typeof memoryStore>
  beforeEach(() => {
    store = memoryStore()
  })

  it('keeps the signed self-delegation per chain, redeeming wallet and voice owner', () => {
    saveSelfDelegation(store, ownKey, own)
    expect(loadSelfDelegation(store, ownKey)).toEqual(own)
    // the same wallet in another case is the same wallet
    const upper = WALLET.toUpperCase().replace('0X', '0x') as Address // same address, other case
    expect(loadSelfDelegation(store, { chainId: 13579, redeemer: upper, owner: upper })).toEqual(own)
  })

  it('does not hand one wallet or chain the delegation of another', () => {
    saveSelfDelegation(store, ownKey, own)
    expect(loadSelfDelegation(store, { ...ownKey, chainId: 1155 })).toBeNull()
    expect(loadSelfDelegation(store, { chainId: 13579, redeemer: OTHER_OWNER, owner: OTHER_OWNER })).toBeNull()
  })

  it('keeps a leaf for another owner beside the own self-delegation, neither shadowing the other (ADR 0022)', () => {
    saveSelfDelegation(store, ownKey, own)
    saveSelfDelegation(store, leafKey, leaf)
    expect(loadSelfDelegation(store, ownKey)).toEqual(own)
    expect(loadSelfDelegation(store, leafKey)).toEqual(leaf)
    clearSelfDelegation(store, leafKey)
    expect(loadSelfDelegation(store, ownKey)).toEqual(own)
  })

  it('drops a delegation whose delegate is not the redeeming wallet', () => {
    saveSelfDelegation(store, ownKey, { ...own, delegate: VA })
    expect(loadSelfDelegation(store, ownKey)).toBeNull()
  })

  it('ignores a corrupt entry', () => {
    saveSelfDelegation(store, ownKey, own)
    for (const key of store.dump.keys()) store.setItem(key, '{not json')
    expect(loadSelfDelegation(store, ownKey)).toBeNull()
  })

  it('forgets on request', () => {
    saveSelfDelegation(store, ownKey, own)
    clearSelfDelegation(store, ownKey)
    expect(loadSelfDelegation(store, ownKey)).toBeNull()
  })
})
