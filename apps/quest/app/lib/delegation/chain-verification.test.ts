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

import { checkChainShape, delegationHash, verifyChain, verifyManagerLink } from './chain-verification'
import { buildManagerDelegation, buildManagerLink, deriveDelegationManager, type DelegationManagerAccount } from './delegation-manager'
import { buildRelay, expiryCaveat } from './delegations'
import { FRAMEWORK } from './framework'
import { questVoteCaveat, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { signDelegation, type SignedDelegation } from './signing'
import { deriveVotingAccount } from './voting-account'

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
let M_A: DelegationManagerAccount
let M_B: DelegationManagerAccount
let M_C: DelegationManagerAccount
/** A's voting account → A's delegation manager. */
let linkA: SignedDelegation
/** A's manager → B's manager: the delegation. */
let aToB: SignedDelegation
/** B's manager → C's manager: the relay. */
let bToC: SignedDelegation
let linkC: SignedDelegation
/** C's manager → C's manager: a voice handed back to its owner. */
let ownC: SignedDelegation
/** Every account of the fixture, with the wallet whose signature it accepts. */
let OWNERS: Record<Address, Address>

beforeAll(async () => {
  VA_A = (await deriveVotingAccount(CHAIN, A.address)).address
  VA_C = (await deriveVotingAccount(CHAIN, C.address)).address
  ;[M_A, M_B, M_C] = await Promise.all([A, B, C].map((w) => deriveDelegationManager(CHAIN, w.address)))
  OWNERS = { [VA_A]: A.address, [VA_C]: C.address, [M_A.address]: A.address, [M_B.address]: B.address, [M_C.address]: C.address }
  linkA = await signDelegation(walletOf(A), buildManagerLink({ multivault: CONFIG.multivault, votingAccount: VA_A, manager: M_A }), CHAIN)
  aToB = await signDelegation(
    walletOf(A),
    buildManagerDelegation({
      config: CONFIG,
      link: linkA,
      ownerWallet: A.address,
      delegateManager: M_B.address,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther('2'),
      expiresAt: 1_900_000_000n,
    }),
    CHAIN,
  )
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({ config: CONFIG, parent: aToB, carrierWallet: M_B.address, nextWallet: M_C.address, domainId: QUEST }),
    CHAIN,
  )
  linkC = await signDelegation(walletOf(C), buildManagerLink({ multivault: CONFIG.multivault, votingAccount: VA_C, manager: M_C }), CHAIN)
  // never built by the app (`buildManagerDelegation` refuses it): the delegate swapped by hand
  const toB = buildManagerDelegation({ config: CONFIG, link: linkC, ownerWallet: C.address, delegateManager: M_B.address, domainId: CONFIG.collectionId, capPerQuest: 1n })
  ownC = await signDelegation(walletOf(C), { ...toB, delegate: M_C.address }, CHAIN)
})

describe('delegationHash', () => {
  it('is the framework’s EIP-712 struct hash, args left out', () => {
    expect(delegationHash(aToB)).toBe(getDelegationHashOffchain(aToB))
    const withArgs = { ...aToB, caveats: aToB.caveats.map((c) => ({ ...c, args: '0x1234' as Hex })) }
    expect(delegationHash(withArgs)).toBe(aToB.hash)
  })
})

describe('checkChainShape (ADR 0012)', () => {
  const shape = (chain: Delegation[], redeemer: Address = M_C.address) => checkChainShape(chain, { redeemer, config: CONFIG })

  it('accepts a relayed voice, leaf to root, and names its owner from QuestVoteEnforcer’s terms', () => {
    expect(shape([bToC, aToB, linkA])).toEqual({ ok: true, owner: A.address, hashes: [bToC.hash, aToB.hash, linkA.hash] })
  })

  it('accepts a delegation given directly', () => {
    expect(shape([aToB, linkA], M_B.address)).toMatchObject({ ok: true, owner: A.address })
  })

  it('refuses a voice that does not stand on its owner’s link to its delegation manager', () => {
    expect(shape([linkA], M_A.address)).toEqual({ ok: false, fault: { kind: 'no-manager-link' } })
    // a link whose caveats name another wallet than the voice's owner
    expect(shape([{ ...aToB, authority: linkC.hash, delegator: M_C.address }, linkC], M_B.address)).toEqual({ ok: false, fault: { kind: 'no-manager-link' } })
  })

  it('refuses a self-delegation: the wallet votes its own voice directly (ADR 0012)', () => {
    expect(shape([ownC, linkC])).toEqual({ ok: false, fault: { kind: 'self-delegation' } })
  })

  it('refuses an empty chain', () => {
    expect(shape([])).toEqual({ ok: false, fault: { kind: 'empty' } })
  })

  it('refuses a chain whose leaf is not delegated to the redeemer', () => {
    expect(shape([aToB, linkA], M_C.address)).toEqual({ ok: false, fault: { kind: 'not-the-redeemer', delegate: M_B.address, redeemer: M_C.address } })
  })

  it('refuses ANY_DELEGATE anywhere in the chain', () => {
    // ANY_BENEFICIARY is typed as a plain string by the SDK; it is an address
    const any = ANY_BENEFICIARY as Address
    expect(shape([{ ...aToB, delegate: any }, linkA], any)).toEqual({ ok: false, fault: { kind: 'any-delegate', index: 0 } })
  })

  it('refuses a link whose authority is not its parent’s hash, or whose delegator is not its parent’s delegate', () => {
    expect(shape([{ ...bToC, authority: `0x${'99'.repeat(32)}` }, aToB, linkA])).toEqual({ ok: false, fault: { kind: 'broken-authority', index: 0 } })
    expect(shape([{ ...bToC, delegator: A.address }, aToB, linkA])).toEqual({ ok: false, fault: { kind: 'broken-link', index: 0 } })
  })

  it('refuses a root that does not stand on ROOT_AUTHORITY', () => {
    expect(shape([{ ...aToB, authority: `0x${'99'.repeat(32)}` }], M_B.address)).toEqual({ ok: false, fault: { kind: 'not-rooted' } })
  })

  it('refuses any link other than QuestVoteEnforcer, optionally followed by TimestampEnforcer', () => {
    const [enforcer, expiry] = aToB.caveats
    const other = { enforcer: '0x7777777777777777777777777777777777777777' as Address, terms: '0x' as Hex, args: '0x' as Hex }
    const variants: Delegation['caveats'][] = [
      [],
      [expiry],
      [expiry, enforcer],
      [enforcer, expiry, expiry],
      [enforcer, other],
      [{ ...enforcer, enforcer: '0x6666666666666666666666666666666666666666' }],
      [{ ...enforcer, terms: '0x1234' }],
      [enforcer, { ...expiryCaveat(5n), terms: '0x00' }],
    ]
    for (const caveats of variants) {
      // the tampered link keeps its parent: the fault is in its caveats, not in the chain
      expect(shape([{ ...aToB, caveats }, linkA], M_B.address)).toEqual({ ok: false, fault: { kind: 'caveats', index: 0 } })
    }
  })

  it('refuses a relay that names another owner than its root', () => {
    const otherOwner = { ...bToC, caveats: [questVoteCaveat(CONFIG, { wallet: B.address, domainId: QUEST, capPerQuest: 1n })] }
    expect(shape([{ ...otherOwner, authority: aToB.hash }, aToB, linkA])).toEqual({ ok: false, fault: { kind: 'mixed-owners', index: 0 } })
  })

  it('refuses a relay of a voice handed back to its owner', () => {
    const relaysSelf = {
      ...bToC,
      delegator: M_C.address,
      authority: ownC.hash,
      delegate: M_B.address,
      caveats: [questVoteCaveat(CONFIG, { wallet: C.address, domainId: QUEST, capPerQuest: 1n })],
    }
    expect(shape([relaysSelf, ownC, linkC], M_B.address)).toEqual({ ok: false, fault: { kind: 'self-delegation' } })
  })
})

describe('verifyChain', () => {
  const verify = (chain: Delegation[], reads: PublicClient, redeemer: Address = M_C.address) =>
    verifyChain(reads, chain, { redeemer, config: CONFIG })
  const without = (...accounts: Address[]) =>
    Object.fromEntries(Object.entries(OWNERS).filter(([a]) => !accounts.some((x) => isAddressEqual(x, a as Address)))) as Record<Address, Address> // keys are addresses

  it('accepts a signed, live chain rooted in the owner’s voting account and delegation manager', async () => {
    const reads = chainReads({ owners: OWNERS })
    expect(await verify([bToC, aToB, linkA], reads)).toEqual({ ok: true, owner: A.address, hashes: [bToC.hash, aToB.hash, linkA.hash] })
  })

  it('refuses a root delegator that is not the owner’s voting account', async () => {
    const moved = { ...linkA, delegator: VA_C }
    const child = { ...aToB, authority: delegationHash(moved) }
    expect(await verify([child, moved], chainReads({ owners: OWNERS }), M_B.address)).toEqual({
      ok: false,
      fault: { kind: 'root-not-voting-account', delegator: VA_C, expected: VA_A },
    })
  })

  it('refuses a root delegate that is not the owner’s delegation manager', async () => {
    const moved = { ...linkA, delegate: M_C.address }
    const child = { ...aToB, authority: delegationHash(moved), delegator: M_C.address }
    expect(await verify([child, moved], chainReads({ owners: OWNERS }), M_B.address)).toEqual({
      ok: false,
      fault: { kind: 'root-not-manager', delegate: M_C.address, expected: M_A.address },
    })
  })

  it('refuses a link its account does not accept (ERC-1271)', async () => {
    const reads = chainReads({ owners: OWNERS })
    const resigned = await signDelegation(walletOf(B), aToB, CHAIN)
    expect(await verify([resigned, linkA], reads, M_B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
    const relay = await signDelegation(walletOf(C), bToC, CHAIN)
    expect(await verify([relay, aToB, linkA], reads)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
  })

  it('refuses a link whose account is not deployed: the manager would check ECDSA against it', async () => {
    expect(await verify([aToB, linkA], chainReads({ owners: without(M_A.address) }), M_B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 0 } })
    expect(await verify([aToB, linkA], chainReads({ owners: without(VA_A) }), M_B.address)).toEqual({ ok: false, fault: { kind: 'bad-signature', index: 1 } })
  })

  it('accepts a delegation to a manager that is not deployed yet', async () => {
    expect(await verify([aToB, linkA], chainReads({ owners: without(M_B.address) }), M_B.address)).toMatchObject({ ok: true, owner: A.address })
  })

  it('refuses a chain with a revoked link (disabledDelegations)', async () => {
    const reads = chainReads({ owners: OWNERS, disabled: [aToB.hash] })
    expect(await verify([bToC, aToB, linkA], reads)).toEqual({ ok: false, fault: { kind: 'disabled', index: 1, hash: aToB.hash } })
  })

  it('stops on a shape fault before any read', async () => {
    const reads = { getCode: async () => { throw new Error('no read expected') } } as unknown as PublicClient // never reached
    expect(await verify([], reads)).toEqual({ ok: false, fault: { kind: 'empty' } })
  })
})

describe('verifyManagerLink', () => {
  it('accepts the wallet’s signed link, and nothing else as one', async () => {
    const reads = chainReads({ owners: OWNERS })
    expect(await verifyManagerLink(reads, linkA, { wallet: A.address, config: CONFIG })).toEqual({ ok: true, owner: A.address, hashes: [linkA.hash] })
    expect(await verifyManagerLink(reads, linkA, { wallet: C.address, config: CONFIG })).toEqual({ ok: false, fault: { kind: 'no-manager-link' } })
    expect(await verifyManagerLink(reads, aToB, { wallet: A.address, config: CONFIG })).toEqual({ ok: false, fault: { kind: 'no-manager-link' } })
    expect(await verifyManagerLink(chainReads({ owners: OWNERS, disabled: [linkA.hash] }), linkA, { wallet: A.address, config: CONFIG })).toMatchObject({
      ok: false,
      fault: { kind: 'disabled' },
    })
  })
})
