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
import { decodeQuestScopeTerms, questScopeCaveat, type QuestScopeConfig } from './quest-scope'
import {
  VOTE_SELECTORS,
  buildSelfDelegation,
  delegationTypedData,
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

  it('carries the caveats of spec ch. 5.3 minus the spending cap (ADR 0021; QuestScope pending)', () => {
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

  it('has no NativeTokenTransferAmount cap: the wallet votes with its own TRUST (ADR 0021)', () => {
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

describe('the self-delegation once QuestScope is deployed (spec ch. 5.2, ADR 0046)', () => {
  // Placeholders: QuestScope is not deployed anywhere yet; never real ids.
  const CONFIG: QuestScopeConfig = {
    chainId: CHAIN,
    multivault: MULTIVAULT,
    questScope: '0x5555555555555555555555555555555555555555',
    collectionId: `0x${'c0'.repeat(32)}`,
  }
  const scoped = () =>
    buildSelfDelegation({
      chainId: CHAIN,
      votingAccount: VA,
      wallet: OWNER.address,
      multivault: MULTIVAULT,
      questScope: CONFIG,
    })
  const unscoped = () =>
    buildSelfDelegation({ chainId: CHAIN, votingAccount: VA, wallet: OWNER.address, multivault: MULTIVAULT })

  it('carries AllowedTargets, AllowedMethods with the four vote methods, then QuestScope naming its own wallet', () => {
    const d = scoped()
    expect(d.caveats.map((c) => c.enforcer)).toEqual([
      FRAMEWORK.enforcers.allowedTargets,
      FRAMEWORK.enforcers.allowedMethods,
      CONFIG.questScope,
    ])
    expect(split(d.caveats[1].terms, 4)).toEqual(VOTE_SELECTORS)
    expect(decodeQuestScopeTerms(d.caveats[2].terms)).toEqual({
      wallet: OWNER.address,
      collectionId: CONFIG.collectionId,
    })
  })

  it('has no ValueLte cap: the 1 TRUST cap binds delegates only (spec ch. 5.3)', () => {
    expect(scoped().caveats.map((c) => c.enforcer)).not.toContain(FRAMEWORK.enforcers.valueLte)
  })

  it('refuses a QuestScope config of another chain or vault', () => {
    const build = (questScope: QuestScopeConfig) =>
      buildSelfDelegation({ chainId: CHAIN, votingAccount: VA, wallet: OWNER.address, multivault: MULTIVAULT, questScope })
    expect(() => build({ ...CONFIG, chainId: 1155 })).toThrow(/chain/)
    expect(() => build({ ...CONFIG, multivault: '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6' })).toThrow(/vault/)
  })

  const fits = (d: ReturnType<typeof scoped>, questScope?: QuestScopeConfig) =>
    selfDelegationFits(d, { votingAccount: VA, multivault: MULTIVAULT, questScope })

  it('treats a stored self-delegation without QuestScope as stale once the chain has it', () => {
    expect(fits(unscoped(), CONFIG)).toBe(false)
    expect(fits(scoped(), CONFIG)).toBe(true)
  })

  it('treats one signed for another QuestScope or collection as stale', () => {
    expect(fits(scoped(), { ...CONFIG, questScope: '0x7777777777777777777777777777777777777777' })).toBe(false)
    expect(fits(scoped(), { ...CONFIG, collectionId: `0x${'c1'.repeat(32)}` })).toBe(false)
  })

  it('treats one whose QuestScope names another wallet, or with an extra caveat, as stale', () => {
    const d = scoped()
    const otherOwner = { ...d, caveats: [d.caveats[0], d.caveats[1], questScopeCaveat(CONFIG, { wallet: VA })] }
    expect(fits(otherOwner, CONFIG)).toBe(false)
    expect(fits({ ...d, caveats: [...d.caveats, d.caveats[0]] }, CONFIG)).toBe(false)
  })

  it('keeps step 1 behaviour while the chain has no QuestScope', () => {
    expect(fits(unscoped())).toBe(true)
  })
})
