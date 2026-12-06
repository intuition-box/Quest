// @vitest-environment node
import { ROOT_AUTHORITY } from '@metamask/smart-accounts-kit'
import {
  createWalletClient,
  custom,
  hexToBigInt,
  recoverTypedDataAddress,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it } from 'vitest'

import { FRAMEWORK } from './framework'
import {
  VOTE_SELECTORS,
  buildQuestSelfDelegation,
  buildSelfDelegation,
  delegationTypedData,
  questSelfDelegationFits,
  selfDelegationFits,
  signSelfDelegation,
} from './self-delegation'

describe('selfDelegationFits', () => {
  const VA2: Address = '0x3333333333333333333333333333333333333333'
  const d = () =>
    buildSelfDelegation({ chainId: 13579, votingAccount: VA2, wallet: OWNER.address, multivault: MULTIVAULT })

  it('accepts the delegation of this voting account on this vault', () => {
    expect(selfDelegationFits(d(), { votingAccount: VA2, multivault: MULTIVAULT })).toBe(true)
  })

  it('rejects one signed for another vault, such as the unindexed testnet one', () => {
    expect(selfDelegationFits(d(), { votingAccount: VA2, multivault: '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6' })).toBe(false)
  })

  it('rejects one from another voting account', () => {
    expect(selfDelegationFits(d(), { votingAccount: OWNER.address, multivault: MULTIVAULT })).toBe(false)
  })
})

const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const VA: Address = '0x3333333333333333333333333333333333333333'
// Throwaway key, used only to sign typed data offline in this test.
const OWNER = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const CHAIN = 13579

const split = (terms: Hex, size: number) => {
  const out: Hex[] = []
  for (let i = 2; i < terms.length; i += size * 2) out.push(`0x${terms.slice(i, i + size * 2)}`)
  return out
}

describe('buildSelfDelegation', () => {
  const build = () =>
    buildSelfDelegation({ chainId: CHAIN, votingAccount: VA, wallet: OWNER.address, multivault: MULTIVAULT })

  it('goes from the voting account to its own wallet, at the root', () => {
    const d = build()
    expect(d.delegator).toBe(VA)
    expect(d.delegate).toBe(OWNER.address)
    expect(d.authority).toBe(ROOT_AUTHORITY)
    expect(d.signature).toBe('0x')
  })

  it('carries the caveats of spec/plan/quest-delegation.md minus the spending cap (ADR 0003; QuestScope pending)', () => {
    const d = build()
    expect(d.caveats.map((c) => c.enforcer)).toEqual([
      FRAMEWORK.enforcers.allowedTargets,
      FRAMEWORK.enforcers.allowedMethods,
    ])
    const [targets, methods] = d.caveats
    // AllowedTargets: the MultiVault only
    expect(targets.terms.toLowerCase()).toBe(MULTIVAULT.toLowerCase())
    // AllowedMethods: deposit, depositBatch, redeem, redeemBatch
    expect(split(methods.terms, 4)).toEqual(VOTE_SELECTORS)
    expect(VOTE_SELECTORS).toEqual([
      toFunctionSelector('function deposit(address,bytes32,uint256,uint256)'),
      toFunctionSelector('function depositBatch(address,bytes32[],uint256[],uint256[],uint256[])'),
      toFunctionSelector('function redeem(address,bytes32,uint256,uint256,uint256)'),
      toFunctionSelector('function redeemBatch(address,bytes32[],uint256[],uint256[],uint256[])'),
    ])
  })

  it('has no NativeTokenTransferAmount cap: the wallet votes with its own TRUST (ADR 0003)', () => {
    const enforcers = build().caveats.map((c) => c.enforcer.toLowerCase())
    expect(enforcers).not.toContain(FRAMEWORK.enforcers.nativeTokenTransferAmount.toLowerCase())
  })

  it('gives every delegation its own salt', () => {
    const salts = new Set(Array.from({ length: 20 }, () => build().salt))
    expect(salts.size).toBe(20)
    for (const salt of salts) expect(hexToBigInt(salt)).toBeGreaterThan(0n)
  })
})

describe('signSelfDelegation', () => {
  it('is an EIP-712 signature by the wallet, on the DelegationManager domain of this chain', async () => {
    // A wallet client whose transport is never reached: the local account signs.
    const wallet = createWalletClient({
      account: OWNER,
      transport: custom({ request: async () => { throw new Error('no network in this test') } }),
    })
    const unsigned = buildSelfDelegation({ chainId: CHAIN, votingAccount: VA, wallet: OWNER.address, multivault: MULTIVAULT })
    const signed = await signSelfDelegation(wallet, unsigned, CHAIN)

    // a plain 65-byte ECDSA signature: HybridDeleGator checks it against its EOA owner
    expect(signed.signature.length).toBe(2 + 65 * 2)
    const recovered = await recoverTypedDataAddress({
      ...delegationTypedData(unsigned, CHAIN),
      signature: signed.signature,
    })
    expect(recovered).toBe(OWNER.address)
    expect(signed.hash).toMatch(/^0x[0-9a-f]{64}$/)
    expect(delegationTypedData(unsigned, CHAIN).domain).toEqual({
      name: 'DelegationManager',
      version: '1',
      chainId: CHAIN,
      verifyingContract: FRAMEWORK.delegationManager,
    })
  })
})

describe('questSelfDelegationFits (ADR 0013)', () => {
  // Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
  const config = {
    chainId: CHAIN,
    multivault: MULTIVAULT,
    enforcer: '0x5555555555555555555555555555555555555555' as Address,
    collectionId: `0x${'c0'.repeat(32)}` as Hex,
    bestOfId: `0x${'b0'.repeat(32)}` as Hex,
    startsOnId: `0x${'51'.repeat(32)}` as Hex,
    endsOnId: `0x${'e0'.repeat(32)}` as Hex,
  }
  const quest = () => buildQuestSelfDelegation({ config, votingAccount: VA, wallet: OWNER.address })

  it('accepts the Quest form of this voting account and this deployment', () => {
    expect(questSelfDelegationFits(quest(), { votingAccount: VA, config })).toBe(true)
  })

  it('rejects the step 1 form, stored by wallets before the enforcer: they sign again', () => {
    const legacy = buildSelfDelegation({ chainId: CHAIN, votingAccount: VA, wallet: OWNER.address, multivault: MULTIVAULT })
    expect(questSelfDelegationFits(legacy, { votingAccount: VA, config })).toBe(false)
  })

  it('rejects one signed for another enforcer deployment or another voting account', () => {
    expect(
      questSelfDelegationFits(quest(), {
        votingAccount: VA,
        config: { ...config, enforcer: '0x6666666666666666666666666666666666666666' },
      }),
    ).toBe(false)
    expect(questSelfDelegationFits(quest(), { votingAccount: OWNER.address, config })).toBe(false)
  })
})
