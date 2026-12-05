// @vitest-environment node
import { ANY_BENEFICIARY, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  createWalletClient,
  custom,
  decodeAbiParameters,
  hexToBigInt,
  parseEther,
  recoverTypedDataAddress,
  toFunctionSelector,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it } from 'vitest'

import { FRAMEWORK } from './framework'
import { decodeQuestScopeTerms, type QuestScopeConfig } from './quest-scope'
import { buildSelfDelegation, delegationTypedData, signDelegation } from './self-delegation'
import { DELEGATED_CAST_CAP, DEPOSIT_SELECTORS, buildRelay, buildVoiceDelegation } from './voice-delegation'

const CHAIN = 13579
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
// Placeholders: QuestScope is not deployed anywhere yet; never real ids.
const CONFIG: QuestScopeConfig = {
  chainId: CHAIN,
  multivault: MULTIVAULT,
  questScope: '0x5555555555555555555555555555555555555555',
  collectionId: `0x${'c0'.repeat(32)}`,
}
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const B = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a')
const C: Address = '0xcccccccccccccccccccccccccccccccccccccccc'
const D: Address = '0xdddddddddddddddddddddddddddddddddddddddd'
const VA_A: Address = '0x3333333333333333333333333333333333333333'

const voice = (delegateWallet: Address = B.address) =>
  buildVoiceDelegation({
    chainId: CHAIN,
    ownerVotingAccount: VA_A,
    ownerWallet: A.address,
    delegateWallet,
    questScope: CONFIG,
  })

const relayOf = (parent: Delegation, carrierWallet: Address, nextWallet: Address) =>
  buildRelay({ chainId: CHAIN, carrierWallet, nextWallet, parent, questScope: CONFIG })

const split = (terms: Hex, bytes: number) => {
  const out: Hex[] = []
  for (let i = 2; i < terms.length; i += bytes * 2) out.push(`0x${terms.slice(i, i + bytes * 2)}`)
  return out
}

/** AllowedTargets(MultiVault), AllowedMethods(deposit, depositBatch), ValueLte(1 TRUST): every delegate link (ADR 0046). */
const expectDepositOnlyCapped = (d: Delegation) => {
  const [targets, methods, value] = d.caveats
  expect(targets.enforcer).toBe(FRAMEWORK.enforcers.allowedTargets)
  expect(targets.terms.toLowerCase()).toBe(MULTIVAULT.toLowerCase())
  expect(methods.enforcer).toBe(FRAMEWORK.enforcers.allowedMethods)
  expect(split(methods.terms, 4)).toEqual(DEPOSIT_SELECTORS)
  expect(value.enforcer).toBe(FRAMEWORK.enforcers.valueLte)
  expect(decodeAbiParameters([{ type: 'uint256' }], value.terms)).toEqual([parseEther('1')])
}

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({ request: async () => { throw new Error('no network in this test') } }),
  })

describe('delegate caveat policy', () => {
  it('lets a delegate deposit only, deposit and depositBatch (ADR 0041)', () => {
    expect(DEPOSIT_SELECTORS).toEqual([
      toFunctionSelector('function deposit(address,bytes32,uint256,uint256)'),
      toFunctionSelector('function depositBatch(address,bytes32[],uint256[],uint256[],uint256[])'),
    ])
  })

  it('caps a delegated cast at 1 TRUST (ADR 0046)', () => {
    expect(DELEGATED_CAST_CAP).toBe(parseEther('1'))
  })
})

describe('buildVoiceDelegation', () => {
  it('goes from the owner’s voting account to the delegate’s wallet, at the root (ADR 0030)', () => {
    const d = voice()
    expect(d.delegator).toBe(VA_A)
    expect(d.delegate).toBe(B.address)
    expect(d.authority).toBe(ROOT_AUTHORITY)
    expect(d.signature).toBe('0x')
  })

  it('carries AllowedTargets, AllowedMethods(deposits), ValueLte(1 TRUST), then QuestScope naming the owner (spec ch. 5.3)', () => {
    const d = voice()
    expect(d.caveats).toHaveLength(4)
    expectDepositOnlyCapped(d)
    expect(d.caveats[3].enforcer).toBe(CONFIG.questScope)
    expect(decodeQuestScopeTerms(d.caveats[3].terms)).toEqual({ wallet: A.address, collectionId: CONFIG.collectionId })
  })

  it('never lets a delegate redeem: no redeem or redeemBatch selector is signed (ADR 0041)', () => {
    const methods = split(voice().caveats[1].terms, 4)
    expect(methods).not.toContain(toFunctionSelector('function redeem(address,bytes32,uint256,uint256,uint256)'))
    expect(methods).not.toContain(
      toFunctionSelector('function redeemBatch(address,bytes32[],uint256[],uint256[],uint256[])'),
    )
  })

  it('gives every delegation its own salt', () => {
    const salts = new Set(Array.from({ length: 20 }, () => voice().salt))
    expect(salts.size).toBe(20)
    for (const salt of salts) expect(hexToBigInt(salt)).toBeGreaterThan(0n)
  })

  it('never names ANY_DELEGATE: anyone holding the signature could cast the voice', () => {
    expect(() => voice(ANY_BENEFICIARY)).toThrow(/ANY_DELEGATE/)
  })

  it('refuses the zero address and the owner’s own wallet as delegate', () => {
    expect(() => voice(zeroAddress)).toThrow(/zero/)
    expect(() => voice(A.address)).toThrow(/own wallet/)
  })

  it('refuses a QuestScope config of another chain', () => {
    expect(() =>
      buildVoiceDelegation({
        chainId: 1155,
        ownerVotingAccount: VA_A,
        ownerWallet: A.address,
        delegateWallet: B.address,
        questScope: CONFIG,
      }),
    ).toThrow(/chain/)
  })
})

describe('buildRelay', () => {
  const parent = voice()

  it('goes from the carrier’s wallet to the next wallet, the parent’s hash as authority (spec ch. 5.3)', () => {
    const relay = relayOf(parent, B.address, C)
    expect(relay.delegator).toBe(B.address)
    expect(relay.delegate).toBe(C)
    expect(relay.authority).toBe(getDelegationHashOffchain(parent))
    expect(relay.signature).toBe('0x')
  })

  it('carries AllowedTargets, AllowedMethods(deposits), ValueLte(1 TRUST) and no QuestScope, down the chain (ADR 0046)', () => {
    const bc = relayOf(parent, B.address, C)
    expect(bc.caveats).toHaveLength(3)
    expectDepositOnlyCapped(bc)
    expect(bc.caveats.map((c) => c.enforcer)).not.toContain(CONFIG.questScope)
    const cd = relayOf(bc, C, D)
    expect(cd.caveats).toHaveLength(3)
    expectDepositOnlyCapped(cd)
    expect(cd.authority).toBe(getDelegationHashOffchain(bc))
  })

  it('gives every relay its own salt', () => {
    expect(relayOf(parent, B.address, C).salt).not.toBe(relayOf(parent, B.address, C).salt)
  })

  it('refuses a carrier that is not the parent’s delegate: the chain would revert InvalidDelegate', () => {
    expect(() => relayOf(parent, C, D)).toThrow(/delegate/)
  })

  it('never names ANY_DELEGATE, the zero address or the carrier itself', () => {
    expect(() => relayOf(parent, B.address, ANY_BENEFICIARY)).toThrow(/ANY_DELEGATE/)
    expect(() => relayOf(parent, B.address, zeroAddress)).toThrow(/zero/)
    expect(() => relayOf(parent, B.address, B.address)).toThrow(/own wallet/)
  })

  it('refuses to relay a self-delegation: the owner’s own voice is handed on by a voice delegation', () => {
    const self = buildSelfDelegation({
      chainId: CHAIN,
      votingAccount: VA_A,
      wallet: A.address,
      multivault: MULTIVAULT,
      questScope: CONFIG,
    })
    expect(() => relayOf(self, A.address, C)).toThrow(/voice delegation or a relay/)
  })
})

describe('signing', () => {
  it('a voice delegation is signed by the owner’s wallet, which its voting account accepts (ERC-1271)', async () => {
    const unsigned = voice()
    const signed = await signDelegation(walletOf(A), unsigned, CHAIN)
    expect(await recoverTypedDataAddress({ ...delegationTypedData(unsigned, CHAIN), signature: signed.signature })).toBe(
      A.address,
    )
    expect(signed.hash).toBe(getDelegationHashOffchain(unsigned))
  })

  it('a relay is plain EIP-712 typed data signed by the carrier’s EOA', async () => {
    const unsigned = relayOf(voice(), B.address, C)
    const signed = await signDelegation(walletOf(B), unsigned, CHAIN)
    expect(signed.signature.length).toBe(2 + 65 * 2)
    expect(await recoverTypedDataAddress({ ...delegationTypedData(unsigned, CHAIN), signature: signed.signature })).toBe(
      B.address,
    )
  })
})
