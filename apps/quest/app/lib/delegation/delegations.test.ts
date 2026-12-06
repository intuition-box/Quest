// @vitest-environment node
import { ANY_BENEFICIARY, ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  createWalletClient,
  custom,
  encodePacked,
  hexToBigInt,
  parseEther,
  recoverTypedDataAddress,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it } from 'vitest'

import { buildDelegation, buildRelay, delegationTerms, expiryCaveat, expiryOf, validAfterOf } from './delegations'
import { FRAMEWORK } from './framework'
import { decodeQuestVoteTerms, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildQuestSelfDelegation, delegationTypedData, signDelegation } from './self-delegation'

const CHAIN = 13579
// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91',
  enforcer: '0x5555555555555555555555555555555555555555',
  collectionId: `0x${'c0'.repeat(32)}`,
  bestOfId: `0x${'b0'.repeat(32)}`,
  startsOnId: `0x${'51'.repeat(32)}`,
  endsOnId: `0x${'e0'.repeat(32)}`,
}
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const OTHER_QUEST: Hex = `0x${'0b'.repeat(32)}`
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const B = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a')
const C: Address = '0xcccccccccccccccccccccccccccccccccccccccc'
const VA_A: Address = '0x3333333333333333333333333333333333333333'
const TWO = parseEther('2')

const delegation = (over: Partial<Parameters<typeof buildDelegation>[0]> = {}) =>
  buildDelegation({
    config: CONFIG,
    ownerVotingAccount: VA_A,
    ownerWallet: A.address,
    delegateWallet: B.address,
    domainId: CONFIG.collectionId,
    capPerQuest: TWO,
    ...over,
  })

const relay = (parent: Delegation, over: Partial<Parameters<typeof buildRelay>[0]> = {}) =>
  buildRelay({ config: CONFIG, parent, carrierWallet: B.address, nextWallet: C, ...over })

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({ request: async () => { throw new Error('no network in this test') } }),
  })

describe('buildQuestSelfDelegation (ADRs 0003, 0008, 0013)', () => {
  const self = () => buildQuestSelfDelegation({ config: CONFIG, votingAccount: VA_A, wallet: A.address })

  it('goes from the voting account to its own wallet, at the root, unsigned', () => {
    const d = self()
    expect([d.delegator, d.delegate, d.authority, d.signature]).toEqual([VA_A, A.address, ROOT_AUTHORITY, '0x'])
  })

  it('carries QuestVoteEnforcer alone: wallet = owner, domain = the collection, cap = type(uint256).max', () => {
    const d = self()
    expect(d.caveats.map((c) => c.enforcer)).toEqual([CONFIG.enforcer])
    expect(decodeQuestVoteTerms(d.caveats[0].terms)).toEqual({
      wallet: A.address,
      domainId: CONFIG.collectionId,
      capPerQuest: 2n ** 256n - 1n,
    })
  })

  it('gives every self-delegation its own salt', () => {
    expect(new Set(Array.from({ length: 10 }, () => self().salt)).size).toBe(10)
  })
})

describe('buildDelegation: owner’s voting account to a delegate’s wallet (ADR 0004)', () => {
  it('goes from the owner’s voting account to the delegate’s wallet, at the root', () => {
    const d = delegation()
    expect([d.delegator, d.delegate, d.authority, d.signature]).toEqual([VA_A, B.address, ROOT_AUTHORITY, '0x'])
  })

  it('signs the owner’s wallet, the domain and the cap per quest into QuestVoteEnforcer, and nothing else without an expiry', () => {
    const d = delegation({ domainId: QUEST, capPerQuest: parseEther('1') })
    expect(d.caveats.map((c) => c.enforcer)).toEqual([CONFIG.enforcer])
    expect(delegationTerms(d, CONFIG)).toEqual({ wallet: A.address, domainId: QUEST, capPerQuest: parseEther('1') })
  })

  it('adds the standard TimestampEnforcer for an expiry: valid before that second, no start bound', () => {
    const d = delegation({ expiresAt: 1_800_000_000n })
    expect(d.caveats.map((c) => c.enforcer)).toEqual([CONFIG.enforcer, FRAMEWORK.enforcers.timestamp])
    // TimestampEnforcer terms: uint128 after, uint128 before (delegation-framework v1.3.0)
    expect(d.caveats[1].terms).toBe(encodePacked(['uint128', 'uint128'], [0n, 1_800_000_000n]))
    expect(expiryOf(d)).toBe(1_800_000_000n)
    expect(expiryOf(delegation())).toBeNull()
  })

  it('reads a TimestampEnforcer start bound when a delegation carries one', () => {
    const d = delegation()
    const bounded = {
      ...d,
      caveats: [...d.caveats, { ...expiryCaveat(1n), terms: encodePacked(['uint128', 'uint128'], [1_700_000_000n, 0n]) }],
    }
    expect(validAfterOf(bounded)).toBe(1_700_000_000n)
    expect(expiryOf(bounded)).toBeNull()
    expect(validAfterOf(delegation({ expiresAt: 5n }))).toBeNull()
  })

  it('gives every delegation its own salt: disableDelegation blacklists a hash forever', () => {
    const salts = new Set(Array.from({ length: 10 }, () => delegation().salt))
    expect(salts.size).toBe(10)
    for (const salt of salts) expect(hexToBigInt(salt)).toBeGreaterThan(0n)
  })

  it.each<[string, Partial<Parameters<typeof buildDelegation>[0]>]>([
    ['ANY_DELEGATE', { delegateWallet: ANY_BENEFICIARY }],
    ['the zero address', { delegateWallet: zeroAddress }],
    ['the owner’s own wallet', { delegateWallet: A.address }],
    ['the owner’s own voting account', { delegateWallet: VA_A }],
    ['a zero cap', { capPerQuest: 0n }],
    ['an expiry at zero', { expiresAt: 0n }],
    ['an expiry past uint128', { expiresAt: 2n ** 128n }],
  ])('refuses %s', (_label, over) => {
    expect(() => delegation(over)).toThrow()
  })
})

describe('buildRelay: a delegate passes a voice on (ADR 0004)', () => {
  it('goes from the carrier’s wallet to the next wallet, its parent’s hash as authority', () => {
    const parent = delegation()
    const r = relay(parent)
    expect([r.delegator, r.delegate, r.authority]).toEqual([B.address, C, getDelegationHashOffchain(parent)])
  })

  it('keeps the owner’s wallet, the parent’s domain and cap by default', () => {
    expect(delegationTerms(relay(delegation()), CONFIG)).toEqual({
      wallet: A.address,
      domainId: CONFIG.collectionId,
      capPerQuest: TWO,
    })
  })

  it('may narrow the collection to one quest and lower the cap', () => {
    const r = relay(delegation(), { domainId: QUEST, capPerQuest: parseEther('0.5') })
    expect(delegationTerms(r, CONFIG)).toEqual({ wallet: A.address, domainId: QUEST, capPerQuest: parseEther('0.5') })
  })

  it('may add its own expiry', () => {
    expect(expiryOf(relay(delegation(), { expiresAt: 1_800_000_000n }))).toBe(1_800_000_000n)
  })

  it('relays a relay', () => {
    const r1 = relay(delegation())
    const r2 = buildRelay({ config: CONFIG, parent: r1, carrierWallet: C, nextWallet: B.address })
    expect(r2.authority).toBe(getDelegationHashOffchain(r1))
    expect(delegationTerms(r2, CONFIG)?.wallet).toBe(A.address)
  })

  it.each([
    ['a wider domain: one quest back to the collection', { domainId: CONFIG.collectionId }],
    ['another quest', { domainId: OTHER_QUEST }],
    ['a higher cap', { capPerQuest: parseEther('3') }],
    ['a zero cap', { capPerQuest: 0n }],
  ])('refuses %s', (_label, over) => {
    const parent = delegation({ domainId: QUEST })
    expect(() => relay(parent, over)).toThrow()
  })

  it('refuses a carrier that is not the parent’s delegate', () => {
    expect(() => relay(delegation(), { carrierWallet: C, nextWallet: B.address })).toThrow(/delegate/)
  })

  it('refuses to hand the voice to ANY_DELEGATE, the zero address, the carrier or the owner', () => {
    // ANY_BENEFICIARY is typed as a plain string by the SDK; every entry is an address
    for (const nextWallet of [ANY_BENEFICIARY, zeroAddress, B.address, A.address] as Address[]) {
      expect(() => relay(delegation(), { nextWallet })).toThrow()
    }
  })

  it('never relays a self-delegation: the owner delegates with a delegation', () => {
    const self = buildQuestSelfDelegation({ config: CONFIG, votingAccount: VA_A, wallet: A.address })
    expect(() => buildRelay({ config: CONFIG, parent: self, carrierWallet: A.address, nextWallet: C })).toThrow(/self/)
  })

  it('refuses a parent without QuestVoteEnforcer', () => {
    const parent = { ...delegation(), caveats: [] }
    expect(() => relay(parent)).toThrow(/QuestVoteEnforcer/)
  })
})

describe('signDelegation', () => {
  it('signs a delegation for the owner’s voting account and a relay for the carrier, EIP-712 on this chain', async () => {
    const d = delegation()
    const signed = await signDelegation(walletOf(A), d, CHAIN)
    expect(await recoverTypedDataAddress({ ...delegationTypedData(d, CHAIN), signature: signed.signature })).toBe(A.address)
    expect(signed.hash).toBe(getDelegationHashOffchain(d))

    const r = relay(signed)
    const signedRelay = await signDelegation(walletOf(B), r, CHAIN)
    expect(await recoverTypedDataAddress({ ...delegationTypedData(r, CHAIN), signature: signedRelay.signature })).toBe(
      B.address,
    )
  })
})
