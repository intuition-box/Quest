// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { INTUITION_NETWORKS } from './network'

/** Spec ch. 6 step 1: the app runs on the Intuition Core v1.1.0 vaults (ADR 0009). */
describe('Intuition networks', () => {
  it('points testnet at the v1.1.0 MultiVault', () => {
    expect(INTUITION_NETWORKS.testnet.multivault).toBe('0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6')
    expect(INTUITION_NETWORKS.testnet.chain.id).toBe(13579)
  })

  it('keeps mainnet on its v1.1.0 MultiVault', () => {
    expect(INTUITION_NETWORKS.mainnet.multivault).toBe('0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e')
    expect(INTUITION_NETWORKS.mainnet.chain.id).toBe(1155)
  })
})
