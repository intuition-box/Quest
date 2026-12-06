// @vitest-environment node
import { ANY_BENEFICIARY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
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

import { checkChainShape, delegationHash, verifyChain } from './chain-verification'
import { buildDelegation, buildRelay, expiryCaveat } from './delegations'
import { FRAMEWORK } from './framework'
import { questVoteCaveat, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildQuestSelfDelegation, buildSelfDelegation, signDelegation, type SignedDelegation } from './self-delegation'
import { deriveVotingAccount } from './voting-account'

const CHAIN = 13579
/** 2026-12-05T00:00:00Z: when the test delegations are signed. */
const SIGNED = 1_796_428_800n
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
const chainReads = ({ owners, disabled = [] }: { owners: Record<Address, Address>; disabled?: Hex[] }) => {
  const ownerOf = (account: Address) =>
    Object.entries(owners).find(([va]) => isAddressEqual(va as Address, account))?.[1] // keys are addresses
  return {
    getCode: async ({ address }: { address: Address }) => (ownerOf(address) ? '0x60806040' : undefined),
    readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args: readonly unknown[] }) => {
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
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: VA_A,
      ownerWallet: A.address,
      delegateWallet: B.address,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther('2'),
      signedAt: SIGNED,
      expiresAt: 1_900_000_000n,
    }),
    CHAIN,
  )
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({ config: CONFIG, parent: aToB, carrierWallet: B.address, nextWallet: C.address, domainId: QUEST, signedAt: SIGNED, questEnd: SIGNED + 86_400n }),
    CHAIN,
  )
  ownC = await signDelegation(walletOf(C), buildQuestSelfDelegation({ config: CONFIG, votingAccount: VA_C, wallet: C.address }), CHAIN)
})

describe('delegationHash', () => {
  it('is the framework’s EIP-712 struct hash, args left out', () => {
    expect(delegationHash(aToB)).toBe(getDelegationHashOffchain(aToB))
    const withArgs = { ...aToB, caveats: aToB.caveats.map((c) => ({ ...c, args: '0x1234' as Hex })) }
    expect(delegationHash(withArgs)).toBe(aToB.hash)
  })
})

describe('checkChainShape (ADR 0013)', () => {
  const shape = (chain: Delegation[], redeemer: Address = C.address) => checkChainShape(chain, { redeemer, config: CONFIG })

  it('accepts a relayed voice, leaf to root, and names its owner from QuestVoteEnforcer’s terms', () => {
    expect(shape([bToC, aToB])).toEqual({ ok: true, owner: A.address, hashes: [bToC.hash, aToB.hash] })
  })

  it('accepts a delegation given directly and a Quest self-delegation', () => {
    expect(shape([aToB], B.address)).toMatchObject({ ok: true, owner: A.address })
    expect(shape([ownC])).toMatchObject({ ok: true, owner: C.address })
  })

  it('refuses an empty chain', () => {
    expect(shape([])).toEqual({ ok: false, fault: { kind: 'empty' } })
  })

  it('refuses a chain whose leaf is not delegated to the redeemer', () => {
    expect(shape([aToB], C.address)).toEqual({ ok: false, fault: { kind: 'not-the-redeemer', delegate: B.address, redeemer: C.address } })
  })

  it('refuses ANY_DELEGATE anywhere in the chain', () => {
    // ANY_BENEFICIARY is typed as a plain string by the SDK; it is an address
    const any = ANY_BENEFICIARY as Address
    expect(shape([{ ...aToB, delegate: any }], any)).toEqual({ ok: false, fault: { kind: 'any-delegate', index: 0 } })
  })

  it('refuses a link whose authority is not its parent’s hash, or whose delegator is not its parent’s delegate', () => {
    expect(shape([{ ...bToC, authority: `0x${'99'.repeat(32)}` }, aToB])).toEqual({ ok: false, fault: { kind: 'broken-authority', index: 0 } })
    expect(shape([{ ...bToC, delegator: A.address }, aToB])).toEqual({ ok: false, fault: { kind: 'broken-link', index: 0 } })
  })

  it('refuses a root that does not stand on ROOT_AUTHORITY', () => {
    expect(shape([{ ...aToB, authority: `0x${'99'.repeat(32)}` }], B.address)).toEqual({ ok: false, fault: { kind: 'not-rooted' } })
  })

  it('refuses any link other than QuestVoteEnforcer, optionally followed by TimestampEnforcer', () => {
    const [enforcer, expiry] = aToB.caveats
    const legacy = buildSelfDelegation({ chainId: CHAIN, votingAccount: VA_A, wallet: A.address, multivault: CONFIG.multivault })
    const variants: Delegation['caveats'][] = [
      [],
      [expiry],
      [expiry, enforcer],
      [enforcer, expiry, expiry],
      [enforcer, legacy.caveats[0]],
      [{ ...enforcer, enforcer: '0x6666666666666666666666666666666666666666' }],
      [{ ...enforcer, terms: '0x1234' }],
      [enforcer, { ...expiryCaveat(5n), terms: '0x00' }],
    ]
    for (const caveats of variants) {
      expect(shape([{ ...aToB, caveats }], B.address)).toEqual({ ok: false, fault: { kind: 'caveats', index: 0 } })
    }
  })

  it('refuses a step 1 self-delegation: it carries no QuestVoteEnforcer', () => {
    const legacy = { ...buildSelfDelegation({ chainId: CHAIN, votingAccount: VA_C, wallet: C.address, multivault: CONFIG.multivault }) }
    expect(shape([legacy])).toEqual({ ok: false, fault: { kind: 'caveats', index: 0 } })
  })

  it('refuses a relay that names another owner than its root', () => {
    const otherOwner = { ...bToC, caveats: [questVoteCaveat(CONFIG, { wallet: B.address, domainId: QUEST, capPerQuest: 1n })] }
    expect(shape([otherOwner, aToB])).toEqual({ ok: false, fault: { kind: 'mixed-owners', index: 0 } })
  })

  it('refuses a relay of a self-delegation: the app never relays one (ADR 0008)', () => {
    const relaysSelf = {
      ...bToC,
      delegator: C.address,
      authority: ownC.hash,
      delegate: B.address,
      caveats: [questVoteCaveat(CONFIG, { wallet: C.address, domainId: QUEST, capPerQuest: 1n })],
    }
    expect(shape([relaysSelf, ownC], B.address)).toEqual({ ok: false, fault: { kind: 'relays-self-delegation' } })
  })
})

describe('verifyChain', () => {
  const verify = (chain: Delegation[], reads: PublicClient, redeemer: Address = C.address) =>
    verifyChain(reads, chain, { redeemer, config: CONFIG })

  it('accepts a signed, live chain rooted in the owner’s voting account', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } })
    expect(await verify([bToC, aToB], reads)).toEqual({ ok: true, owner: A.address, hashes: [bToC.hash, aToB.hash] })
  })

  it('refuses a root delegator that is not the owner’s voting account', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address, [VA_C]: C.address } })
    expect(await verify([{ ...aToB, delegator: VA_C }], reads, B.address)).toEqual({
      ok: false,
      fault: { kind: 'root-not-voting-account', delegator: VA_C, expected: VA_A },
    })
  })

  it('refuses a delegation its voting account does not accept (ERC-1271)', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } })
    const resigned = await signDelegation(walletOf(B), aToB, CHAIN)
    expect(await verify([resigned], reads, B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a relay not signed by its delegator’s key (ECDSA)', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } })
    const resigned = await signDelegation(walletOf(C), bToC, CHAIN)
    expect(await verify([resigned, aToB], reads)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a delegation whose voting account is not deployed: the manager would check ECDSA against it', async () => {
    expect(await verify([aToB], chainReads({ owners: {} }), B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a chain with a revoked link (disabledDelegations)', async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address }, disabled: [aToB.hash] })
    expect(await verify([bToC, aToB], reads)).toEqual({ ok: false, fault: { kind: 'disabled', index: 1, hash: aToB.hash } })
  })

  it('stops on a shape fault before any read', async () => {
    const reads = { getCode: async () => { throw new Error('no read expected') } } as unknown as PublicClient // never reached
    expect(await verify([], reads)).toEqual({ ok: false, fault: { kind: 'empty' } })
  })
})
