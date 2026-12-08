// @vitest-environment node
import {
  createWalletClient,
  custom,
  getAddress,
  isAddressEqual,
  keccak256,
  recoverAddress,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { beforeAll, describe, expect, it } from 'vitest'

import { findCycle } from './cycles'
import { FRAMEWORK } from './framework'
import type { GraphqlRequest } from '../quest/schedule'
import { buildManagerDelegation, buildManagerLink, deriveDelegationManager } from './delegation-manager'
import { buildRelay } from './delegations'
import { encodePublication } from './publication'
import { delegationEdges, findCarried, listPublishedBy } from './published-delegations'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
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
const PREDICATE: Hex = `0x${'d7'.repeat(32)}`
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const B = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a')
const C = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6')
const D = privateKeyToAccount('0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a')

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({ request: async () => { throw new Error('no network in this test') } }),
  })

const atomOf = (wallet: Address) => keccak256(stringToHex(getAddress(wallet)))

/** One triple `(delegation, delegates to, account)` as the indexer holds it. */
type Row = {
  tripleId: Hex
  createdAt: string
  creator: Address
  account: Address
  description: string | null
  /** Wallets holding a position on the triple. */
  holders: Address[]
}

let rowCount = 0
/** The wallets behind each fixture delegation's accounts: [delegator's, delegate's]. */
const WALLETS = new WeakMap<SignedDelegation, [Address, Address]>()
const walletsOf = (delegation: SignedDelegation) => {
  const wallets = WALLETS.get(delegation)
  if (!wallets) throw new Error('fixture delegation without wallets')
  return wallets
}

const row = (
  delegation: SignedDelegation,
  {
    creator,
    at,
    account = walletsOf(delegation)[1],
    chainId = CHAIN,
    holders = [],
    delegatorWallet = walletsOf(delegation)[0],
  }: { creator: Address; at: string; account?: Address; chainId?: number; holders?: Address[]; delegatorWallet?: Address },
): Row => ({
  holders,
  tripleId: `0x${(++rowCount).toString(16).padStart(64, '0')}`,
  createdAt: at,
  creator,
  account,
  description: encodePublication({ chainId, delegation, delegatorWallet, delegateWallet: walletsOf(delegation)[1] }).description,
})

/** The documents' only filters: predicate, object, creator, a description pattern, and `_or` of them. */
type Where = {
  predicate_id?: { _eq: string }
  object_id?: { _eq: string }
  creator_id?: { _eq: string }
  subject?: { value: { thing: { description: { _ilike: string } } } }
  _or?: Where[]
}

const matches = (r: Row, where: Where): boolean => {
  if (where.object_id && atomOf(r.account) !== where.object_id._eq) return false
  if (where.creator_id && r.creator !== where.creator_id._eq) return false
  if (where.subject) {
    // `%text%`, in any case
    const text = where.subject.value.thing.description._ilike.replaceAll('%', '').toLowerCase()
    if (!r.description?.toLowerCase().includes(text)) return false
  }
  return !where._or || where._or.some((w) => matches(r, w))
}

/**
 * The indexer at the network boundary: the published triples, filtered as
 * the query asks, newest first, with the Quest publisher's position if any.
 */
const indexer = (rows: Row[]) => {
  const gql: GraphqlRequest = async (_query, variables) => {
    const where = variables.where as Where
    expect(where.predicate_id?._eq).toBe(PREDICATE)
    const publisher = variables.publisher as Address
    const triples = rows
      .filter((r) => matches(r, where))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        term_id: r.tripleId,
        created_at: r.createdAt,
        creator_id: r.creator,
        positions: r.holders.includes(publisher) ? [{ shares: '1000000000000000' }] : [],
        subject: { value: { thing: r.description === null ? null : { description: r.description } } },
        object: { data: r.account },
      }))
    return { triples }
  }
  return gql
}

const ERC1271_MAGIC = '0x1626ba7e'

/** Chain reads at the network boundary: voting accounts answer ERC-1271, the manager knows disabled hashes. */
const chainReads = ({ owners, disabled = [] }: { owners: Record<Address, Address>; disabled?: Hex[] }) => {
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
      if (functionName === 'calculateAtomId') {
        expect(address).toBe(CONFIG.multivault)
        return keccak256(args[0] as Hex) // the atom data
      }
      if (functionName === 'isValidSignature') {
        const [hash, signature] = args as [Hex, Hex] // the ERC-1271 call's two arguments
        const signer = await recoverAddress({ hash, signature }).catch(() => null)
        const owner = ownerOf(address)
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

let owners: Record<Address, Address>
let M_A: Address
/** A's and C's voting accounts linked to their delegation managers. */
let linkA: SignedDelegation
let linkC: SignedDelegation
let aToB: SignedDelegation
let aToD: SignedDelegation
let aToC: SignedDelegation
let bToC: SignedDelegation
let cToD: SignedDelegation

beforeAll(async () => {
  const vaA = (await deriveVotingAccount(CHAIN, A.address)).address
  const vaC = (await deriveVotingAccount(CHAIN, C.address)).address
  const [mA, mB, mC, mD] = await Promise.all([A, B, C, D].map((w) => deriveDelegationManager(CHAIN, w.address)))
  M_A = mA.address
  // D's manager is not deployed: a delegation can name it all the same
  owners = { [vaA]: A.address, [vaC]: C.address, [mA.address]: A.address, [mB.address]: B.address, [mC.address]: C.address }
  const named = (d: SignedDelegation, from: typeof A, to: typeof A) => {
    WALLETS.set(d, [from.address, to.address])
    return d
  }
  linkA = named(await signDelegation(walletOf(A), buildManagerLink({ multivault: CONFIG.multivault, votingAccount: vaA, manager: mA }), CHAIN), A, A)
  linkC = named(await signDelegation(walletOf(C), buildManagerLink({ multivault: CONFIG.multivault, votingAccount: vaC, manager: mC }), CHAIN), C, C)
  const voice = async (owner: typeof A, link: SignedDelegation, to: typeof A, toManager: Address) =>
    named(
      await signDelegation(
        walletOf(owner),
        buildManagerDelegation({ config: CONFIG, link, ownerWallet: owner.address, delegateManager: toManager, domainId: CONFIG.collectionId, capPerQuest: 10n ** 18n }),
        CHAIN,
      ),
      owner,
      to,
    )
  aToB = await voice(A, linkA, B, mB.address)
  aToD = await voice(A, linkA, D, mD.address)
  aToC = await voice(A, linkA, C, mC.address)
  cToD = await voice(C, linkC, D, mD.address)
  bToC = named(
    await signDelegation(walletOf(B), buildRelay({ config: CONFIG, parent: aToB, carrierWallet: mB.address, nextWallet: mC.address }), CHAIN),
    B,
    C,
  )
})

const T0 = '2026-12-05T09:00:00+00:00'
const T1 = '2026-12-05T10:00:00+00:00'
const T2 = '2026-12-05T11:00:00+00:00'
const T3 = '2026-12-05T12:00:00+00:00'

/** A's link to its manager is published in every case: no voice of A's stands without it. */
const ctx = (rows: Row[], disabled: Hex[] = [], publisher: Address | null = null) => ({
  gql: indexer([...rows, row(linkA, { creator: A.address, at: T0 })]),
  client: chainReads({ owners, disabled }),
  config: CONFIG,
  predicateId: PREDICATE,
  publisher,
})

// The Quest publisher (ADR 0027): a wallet with no delegation of its own.
const PUBLISHER = getAddress('0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234')

describe('findCarried', () => {
  it('finds a delegation given to the wallet, verified, with its owner and chain', async () => {
    const r = row(aToC, { creator: A.address, at: T1 })
    expect(await findCarried(ctx([r]), C.address)).toEqual([
      { usable: true, tripleId: r.tripleId, publishedAt: T1, delegate: C.address, owner: A.address, chain: [aToC, linkA], link: false, wallets: [A.address, C.address] },
    ])
  })

  it('finds the wallet’s own link to its delegation manager, which carries no voice', async () => {
    expect(await findCarried(ctx([]), A.address)).toMatchObject([{ usable: true, delegate: A.address, owner: A.address, chain: [linkA], link: true, wallets: [A.address] }])
  })

  it('rebuilds a relayed voice’s chain from its parent’s publication', async () => {
    const parent = row(aToB, { creator: A.address, at: T1 })
    const relay = row(bToC, { creator: B.address, at: T2 })
    expect(await findCarried(ctx([parent, relay]), C.address)).toEqual([
      { usable: true, tripleId: relay.tripleId, publishedAt: T2, delegate: C.address, owner: A.address, chain: [bToC, aToB, linkA], link: false, wallets: [A.address, B.address, C.address] },
    ])
  })

  it('returns each unusable publication with its fault', async () => {
    const rows = [
      { ...row(aToC, { creator: A.address, at: T1 }), description: null },
      { ...row(aToC, { creator: A.address, at: T1 }), description: '{"type":"other"}' },
      row(aToC, { creator: A.address, at: T1, chainId: 1155 }),
      row(aToB, { creator: A.address, at: T1, account: C.address }),
      row(aToC, { creator: B.address, at: T1 }),
      row(bToC, { creator: B.address, at: T1 }),
      // D claims A's delegation as its own: A's manager is not D's
      row(aToC, { creator: D.address, at: T1, delegatorWallet: D.address }),
    ]
    const faults = (await findCarried(ctx(rows), C.address)).map((v) => (v.usable ? null : v.fault))
    expect(faults).toEqual([
      { kind: 'unreadable' },
      { kind: 'unreadable' },
      { kind: 'other-chain', chainId: 1155 },
      { kind: 'delegate-mismatch', delegate: B.address },
      { kind: 'not-published-by-signer', publisher: B.address, signer: A.address },
      { kind: 'parent-missing' },
      { kind: 'delegator-mismatch', delegator: M_A },
    ])
  })

  it('returns a revoked delegation with the chain fault', async () => {
    const r = row(aToC, { creator: A.address, at: T1 })
    expect(await findCarried(ctx([r], [aToC.hash]), C.address)).toMatchObject([
      { usable: false, fault: { kind: 'chain', fault: { kind: 'disabled', index: 0, hash: aToC.hash } } },
    ])
  })

  it('rejects an indexer response that is not the triples list', async () => {
    const bad = { ...ctx([]), gql: async () => ({ triples: [{ term_id: 'x' }] }) }
    await expect(findCarried(bad, C.address)).rejects.toThrow()
  })
})

describe('listPublishedBy', () => {
  it('lists what a wallet published, newest first: a wallet may delegate to several people (ADR 0004)', async () => {
    const first = row(aToB, { creator: A.address, at: T1 })
    const second = row(aToD, { creator: A.address, at: T2 })
    const relay = row(bToC, { creator: B.address, at: T3 })
    expect(await listPublishedBy(ctx([first, second, relay]), A.address)).toMatchObject([
      { usable: true, tripleId: second.tripleId, delegate: D.address, owner: A.address },
      { usable: true, tripleId: first.tripleId, delegate: B.address, owner: A.address },
      { usable: true, link: true },
    ])
  })
})

describe('delegationEdges', () => {
  it('builds the live wallet-to-wallet edges findCycle needs', async () => {
    const rows = [
      row(aToC, { creator: A.address, at: T2 }),
      row(bToC, { creator: B.address, at: T2 }),
      row(cToD, { creator: C.address, at: T2 }), // revoked
      row(aToD, { creator: B.address, at: T3 }), // not published by its signer
      { ...row(aToD, { creator: A.address, at: T3 }), description: 'garbage' },
    ]
    const edges = await delegationEdges(ctx(rows, [cToD.hash]))
    expect(edges).toEqual([
      { from: A.address, to: C.address },
      { from: B.address, to: C.address },
    ])
    expect(findCycle(edges, { from: C.address, to: A.address })).toEqual({ cycle: true, path: [C.address, A.address, C.address] })
  })
})

describe('the Quest publisher (ADR 0027)', () => {
  it('counts what it published like the signer’s own, while it holds a position', async () => {
    const r = row(aToC, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] })
    expect(await findCarried(ctx([r], [], PUBLISHER), C.address)).toEqual([
      { usable: true, tripleId: r.tripleId, publishedAt: T1, delegate: C.address, owner: A.address, chain: [aToC, linkA], link: false, wallets: [A.address, C.address] },
    ])
  })

  it('stops counting it once the publisher withdrew its position', async () => {
    const r = row(aToC, { creator: PUBLISHER, at: T1 })
    expect(await findCarried(ctx([r], [], PUBLISHER), C.address)).toEqual([
      { usable: false, tripleId: r.tripleId, publishedAt: T1, delegate: C.address, fault: { kind: 'withdrawn' } },
    ])
  })

  it('is a third party like any other where the deployment names no publisher', async () => {
    const r = row(aToC, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] })
    const [found] = await findCarried(ctx([r]), C.address)
    expect(found).toMatchObject({ usable: false, fault: { kind: 'not-published-by-signer', publisher: PUBLISHER, signer: A.address } })
  })

  it('rebuilds a relay’s chain from a parent the publisher published', async () => {
    const parent = row(aToB, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] })
    const relay = row(bToC, { creator: PUBLISHER, at: T2, holders: [PUBLISHER] })
    expect(await findCarried(ctx([parent, relay], [], PUBLISHER), C.address)).toEqual([
      { usable: true, tripleId: relay.tripleId, publishedAt: T2, delegate: C.address, owner: A.address, chain: [bToC, aToB, linkA], link: false, wallets: [A.address, B.address, C.address] },
    ])
  })

  it('lists under the signer what the publisher published for it, and nothing another wallet signed', async () => {
    const mine = row(aToB, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] })
    const own = row(aToD, { creator: A.address, at: T2 })
    const theirs = row(cToD, { creator: PUBLISHER, at: T3, holders: [PUBLISHER] })
    const listed = await listPublishedBy(ctx([mine, own, theirs], [], PUBLISHER), A.address)
    expect(listed.filter((p) => !(p.usable && p.link)).map((p) => p.tripleId)).toEqual([own.tripleId, mine.tripleId])
    expect(listed.every((p) => p.usable)).toBe(true)
    // the relay B signed, which names A's wallet in its terms, is B's
    const relay = row(bToC, { creator: PUBLISHER, at: T3, holders: [PUBLISHER] })
    expect((await listPublishedBy(ctx([mine, relay], [], PUBLISHER), B.address)).map((p) => p.tripleId)).toEqual([relay.tripleId])
  })

  it('draws the cycle graph’s edges from the signer, never from the publisher', async () => {
    const rows = [row(aToB, { creator: PUBLISHER, at: T1, holders: [PUBLISHER] }), row(bToC, { creator: PUBLISHER, at: T2, holders: [PUBLISHER] })]
    expect(await delegationEdges(ctx(rows, [], PUBLISHER))).toEqual(
      expect.arrayContaining([
        { from: A.address, to: B.address },
        { from: B.address, to: C.address },
      ]),
    )
  })
})
