// @vitest-environment node
import { ANY_BENEFICIARY, type Delegation } from '@metamask/smart-accounts-kit'
import { createCaveatBuilder, getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  createWalletClient,
  custom,
  isAddressEqual,
  parseEther,
  recoverAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { beforeAll, describe, expect, it } from 'vitest'

import { verifyVoiceChain, checkChainShape, delegationHash } from './chain-verification'
import { FRAMEWORK, votingEnvironment } from './framework'
import { questScopeCaveat, type QuestScopeConfig } from './quest-scope'
import { VOTE_SELECTORS, buildSelfDelegation, signDelegation, vaultCaveats, type SignedDelegation } from './self-delegation'
import { buildRelay, buildVoiceDelegation } from './voice-delegation'
import { deriveVotingAccount } from './voting-account'

const CHAIN = 13579
// Placeholders: QuestScope is not deployed anywhere yet; never real ids.
const CONFIG: QuestScopeConfig = {
  chainId: CHAIN,
  multivault: '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91',
  questScope: '0x5555555555555555555555555555555555555555',
  collectionId: `0x${'c0'.repeat(32)}`,
}
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const B = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a')
const C = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6')

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({ request: async () => { throw new Error('no network in this test') } }),
  })

const ERC1271_MAGIC = '0x1626ba7e'

/**
 * Chain reads at the network boundary: deployed voting accounts answer
 * ERC-1271 like a HybridDeleGator (their EOA owner's ECDSA signature over the
 * typed-data hash); the DelegationManager knows the disabled hashes.
 */
const chainReads = ({
  owners,
  disabled = [],
}: {
  owners: Record<Address, Address>
  disabled?: Hex[]
}) => {
  const ownerOf = (account: Address) =>
    Object.entries(owners).find(([va]) => isAddressEqual(va as Address, account))?.[1] // keys are addresses
  return {
    getCode: async ({ address }: { address: Address }) => (ownerOf(address) ? '0x60806040' : undefined),
    readContract: async ({
      address,
      functionName,
      args,
    }: {
      address: Address
      functionName: string
      args: readonly unknown[]
    }) => {
      if (functionName === 'isValidSignature') {
        const [hash, signature] = args as [Hex, Hex] // the ERC-1271 call's two arguments
        const owner = ownerOf(address)
        const signer = await recoverAddress({ hash, signature }).catch(() => null)
        return owner && signer && isAddressEqual(owner, signer) ? ERC1271_MAGIC : '0xffffffff'
      }
      if (functionName === 'disabledDelegations') {
        expect(isAddressEqual(address, FRAMEWORK.delegationManager)).toBe(true)
        return disabled.includes(args[0] as Hex) // the hash argument
      }
      throw new Error(`unexpected read ${functionName}`)
    },
  } as unknown as PublicClient // only `getCode` and `readContract` are reached
}

let VA_A: Address
let VA_C: Address
let aToB: SignedDelegation
let bToC: SignedDelegation
let ownC: SignedDelegation

beforeAll(async () => {
  VA_A = (await deriveVotingAccount(CHAIN, A.address)).address
  VA_C = (await deriveVotingAccount(CHAIN, C.address)).address
  aToB = await signDelegation(
    walletOf(A),
    buildVoiceDelegation({
      chainId: CHAIN,
      ownerVotingAccount: VA_A,
      ownerWallet: A.address,
      delegateWallet: B.address,
      questScope: CONFIG,
    }),
    CHAIN,
  )
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({ chainId: CHAIN, carrierWallet: B.address, nextWallet: C.address, parent: aToB, questScope: CONFIG }),
    CHAIN,
  )
  ownC = await signDelegation(
    walletOf(C),
    buildSelfDelegation({
      chainId: CHAIN,
      votingAccount: VA_C,
      wallet: C.address,
      multivault: CONFIG.multivault,
      questScope: CONFIG,
    }),
    CHAIN,
  )
})

describe('delegationHash', () => {
  it('is the framework’s EIP-712 struct hash, args left out', () => {
    expect(delegationHash(aToB)).toBe(getDelegationHashOffchain(aToB))
    const withArgs = { ...aToB, caveats: aToB.caveats.map((c) => ({ ...c, args: '0x1234' as Hex })) }
    expect(delegationHash(withArgs)).toBe(aToB.hash)
  })
})

describe('checkChainShape', () => {
  const shape = (chain: Delegation[], redeemer: Address = C.address) =>
    checkChainShape(chain, { redeemer, questScope: CONFIG })

  it('accepts a relayed voice, leaf to root, and names its owner', () => {
    expect(shape([bToC, aToB])).toEqual({ ok: true, owner: A.address, hashes: [bToC.hash, aToB.hash] })
  })

  it('accepts a voice delegated directly and a self-delegation', () => {
    expect(shape([aToB], B.address)).toMatchObject({ ok: true, owner: A.address })
    expect(shape([ownC])).toMatchObject({ ok: true, owner: C.address })
  })

  it('refuses an empty chain', () => {
    expect(shape([])).toEqual({ ok: false, fault: { kind: 'empty' } })
  })

  it('refuses a chain whose leaf is not delegated to the redeemer', () => {
    expect(shape([aToB], C.address)).toEqual({
      ok: false,
      fault: { kind: 'not-the-redeemer', delegate: B.address, redeemer: C.address },
    })
  })

  it('refuses ANY_DELEGATE anywhere in the chain', () => {
    expect(shape([{ ...aToB, delegate: ANY_BENEFICIARY }], ANY_BENEFICIARY)).toEqual({
      ok: false,
      fault: { kind: 'any-delegate', index: 0 },
    })
  })

  it('refuses a link whose authority is not its parent’s hash', () => {
    expect(shape([{ ...bToC, authority: `0x${'99'.repeat(32)}` }, aToB])).toEqual({
      ok: false,
      fault: { kind: 'broken-authority', index: 0 },
    })
  })

  it('refuses a link whose delegator is not its parent’s delegate', () => {
    expect(shape([{ ...bToC, delegator: A.address }, aToB])).toEqual({
      ok: false,
      fault: { kind: 'broken-link', index: 0 },
    })
  })

  it('refuses a root that does not stand on ROOT_AUTHORITY', () => {
    expect(shape([{ ...aToB, authority: `0x${'99'.repeat(32)}` }], B.address)).toEqual({
      ok: false,
      fault: { kind: 'not-rooted' },
    })
  })

  it('refuses a voice delegation other than AllowedTargets, AllowedMethods(deposits), ValueLte(1 TRUST), QuestScope(owner) (ADR 0046)', () => {
    const [targets, methods, value, scope] = aToB.caveats
    const withRedeem = vaultCaveats(CHAIN, CONFIG.multivault, VOTE_SELECTORS)[1]
    const [twoTrust] = createCaveatBuilder(votingEnvironment(CHAIN))
      .addCaveat('valueLte', { maxValue: parseEther('2') })
      .build()
    const variants: Delegation['caveats'][] = [
      [targets, methods, scope],
      [targets, methods, value],
      [targets, value, methods, scope],
      [targets, methods, value, scope, targets],
      [targets, withRedeem, value, scope],
      [targets, methods, twoTrust, scope],
      [targets, methods, value, questScopeCaveat({ ...CONFIG, collectionId: `0x${'c1'.repeat(32)}` }, { wallet: A.address })],
    ]
    for (const caveats of variants) {
      const result = shape([{ ...aToB, caveats }], B.address)
      expect(result).toEqual({ ok: false, fault: { kind: 'caveats', index: 0 } })
    }
  })

  it('refuses a relay other than AllowedTargets, AllowedMethods(deposits), ValueLte(1 TRUST): no QuestScope on it (ADR 0046)', () => {
    const [targets, methods, value] = bToC.caveats
    const variants: Delegation['caveats'][] = [
      [targets, methods],
      [targets, methods, value, questScopeCaveat(CONFIG, { wallet: A.address })],
      [targets, vaultCaveats(CHAIN, CONFIG.multivault, VOTE_SELECTORS)[1], value],
    ]
    for (const caveats of variants) {
      expect(shape([{ ...bToC, caveats }, aToB])).toEqual({ ok: false, fault: { kind: 'caveats', index: 0 } })
    }
  })

  it('refuses a delegated chain rooted in a self-delegation: it allows redemptions', () => {
    const selfToB = { ...ownC, delegate: B.address }
    expect(shape([selfToB], B.address)).toEqual({ ok: false, fault: { kind: 'caveats', index: 0 } })
  })
})

describe('verifyVoiceChain', () => {
  const verify = (chain: Delegation[], reads: PublicClient, redeemer: Address = C.address) =>
    verifyVoiceChain(reads, chain, { redeemer, questScope: CONFIG })

  it('accepts a signed, live chain rooted in the owner’s voting account', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } })
    expect(await verify([bToC, aToB], reads)).toEqual({ ok: true, owner: A.address, hashes: [bToC.hash, aToB.hash] })
  })

  it('refuses a root delegator that is not the owner’s voting account', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address, [VA_C]: C.address } })
    const forged = { ...aToB, delegator: VA_C }
    expect(await verify([forged], reads, B.address)).toEqual({
      ok: false,
      fault: { kind: 'root-not-voting-account', delegator: VA_C, expected: VA_A },
    })
  })

  it('refuses a voice delegation its voting account does not accept (ERC-1271)', async () => {
    // B signs A's voting account's delegation: recovered signer is not its owner
    const reads = chainReads({ owners: { [VA_A]: A.address } })
    const resigned = await signDelegation(walletOf(B), aToB, CHAIN)
    expect(await verify([resigned], reads, B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a relay not signed by its delegator’s key (ECDSA)', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } })
    const resigned = await signDelegation(walletOf(C), bToC, CHAIN)
    expect(await verify([resigned, aToB], reads)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a voice whose voting account is not deployed: the manager would check ECDSA against it', async () => {
    const reads = chainReads({ owners: {} })
    expect(await verify([aToB], reads, B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a chain with a revoked link (disabledDelegations)', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address }, disabled: [aToB.hash] })
    expect(await verify([bToC, aToB], reads)).toEqual({
      ok: false,
      fault: { kind: 'disabled', index: 1, hash: aToB.hash },
    })
  })

  it('passes on the shape fault before any read', async () => {
    const reads = { getCode: async () => { throw new Error('no read expected') } } as unknown as PublicClient // never reached
    expect(await verify([], reads)).toEqual({ ok: false, fault: { kind: 'empty' } })
  })

  it('verifies the wallet’s own self-delegation', async () => {
    const reads = chainReads({ owners: { [VA_C]: C.address } })
    expect(await verify([ownC], reads)).toEqual({ ok: true, owner: C.address, hashes: [ownC.hash] })
  })
})
