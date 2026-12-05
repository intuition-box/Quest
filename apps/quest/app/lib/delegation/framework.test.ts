// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { FRAMEWORK, votingEnvironment } from './framework'

/**
 * Delegation Framework v1.3.0 canonical addresses, pinned in the project's
 * CLAUDE.md and checked with `cast code` on 13579 and 1155 (ADR 0010).
 */
const CANONICAL = {
  delegationManager: '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3',
  hybridDeleGatorImpl: '0x48dBe696A4D990079e039489bA2053B36E8FFEC4',
  simpleFactory: '0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c',
  entryPoint: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
}

describe('framework', () => {
  it('uses the canonical v1.3.0 addresses', () => {
    expect(FRAMEWORK.delegationManager).toBe(CANONICAL.delegationManager)
    expect(FRAMEWORK.hybridDeleGatorImpl).toBe(CANONICAL.hybridDeleGatorImpl)
    expect(FRAMEWORK.simpleFactory).toBe(CANONICAL.simpleFactory)
    expect(FRAMEWORK.entryPoint).toBe(CANONICAL.entryPoint)
  })

  // AllowedTargets and AllowedMethods: the self-delegation; NativeTokenTransferAmount: voice delegations (ADR 0021)
  it('names the standard enforcers the delegations use', () => {
    expect(FRAMEWORK.enforcers.allowedTargets).toMatch(/^0x[0-9a-fA-F]{40}$/)
    expect(FRAMEWORK.enforcers.allowedMethods).toMatch(/^0x[0-9a-fA-F]{40}$/)
    expect(FRAMEWORK.enforcers.nativeTokenTransferAmount).toMatch(/^0x[0-9a-fA-F]{40}$/)
  })

  // ValueLte caps a delegated cast (ADR 0046); same code hash on 13579 and 1155, read with
  // `cast code 0x92Bf…6A8F | cast keccak` = 0x825495ce…ad19 on 2026-12-05 (ADR 0034)
  it('names the canonical ValueLteEnforcer that caps a delegated cast', () => {
    expect(FRAMEWORK.enforcers.valueLte).toBe('0x92Bf12322527cAA612fd31a0e810472BBB106A8F')
  })

  it.each([13579, 1155])('serves the v1.3.0 environment on Intuition chain %i', (chainId) => {
    const env = votingEnvironment(chainId)
    expect(env.DelegationManager).toBe(CANONICAL.delegationManager)
    expect(env.SimpleFactory).toBe(CANONICAL.simpleFactory)
    expect(env.implementations.HybridDeleGatorImpl).toBe(CANONICAL.hybridDeleGatorImpl)
  })

  it('refuses a chain the framework was not verified on', () => {
    expect(() => votingEnvironment(10)).toThrow(/not verified/)
  })
})
