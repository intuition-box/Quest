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
import { encodePublication, type GraphqlRequest } from './publication'
import {
  currentFallback,
  delegationEdges,
  fallbacksToDisable,
  findCarriedVoices,
  listPublishedBy,
} from './published-delegations'
import type { QuestScopeConfig } from './quest-scope'
import { signDelegation, type SignedDelegation } from './self-delegation'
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
type Row = { tripleId: Hex; createdAt: string; creator: Address; account: Address; description: string | null }

let rowCount = 0
const row = (
  delegation: SignedDelegation,
  {
    creator,
    fallback = false,
    at,
    account = delegation.delegate,
    chainId = CHAIN,
  }: { creator: Address; fallback?: boolean; at: string; account?: Address; chainId?: number },
): Row => ({
  tripleId: `0x${(++rowCount).toString(16).padStart(64, '0')}`,
  createdAt: at,
  creator,
  account,
  description: encodePublication({ chainId, fallback, delegation }).description,
})

/**
 * The indexer at the network boundary: the published triples, filtered as
 * the query asks (predicate, object or creator), newest first.
 */
const indexer = (rows: Row[]) => {
  const gql: GraphqlRequest = async (_query, variables) => {
    const where = variables.where as {
      predicate_id: { _eq: string }
      object_id?: { _eq: string }
      creator_id?: { _eq: string }
    } // the documents' only filters
    expect(where.predicate_id._eq).toBe(PREDICATE)
    const triples = rows
      .filter((r) => !where.object_id || atomOf(r.account) === where.object_id._eq)
      .filter((r) => !where.creator_id || r.creator === where.creator_id._eq)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        term_id: r.tripleId,
        created_at: r.createdAt,
        creator_id: r.creator,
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
let aToB: SignedDelegation
let aToD: SignedDelegation
let aToC: SignedDelegation
let bToC: SignedDelegation
let cToD: SignedDelegation

beforeAll(async () => {
  const vaA = (await deriveVotingAccount(CHAIN, A.address)).address
  const vaC = (await deriveVotingAccount(CHAIN, C.address)).address
  owners = { [vaA]: A.address, [vaC]: C.address }
  const voice = (owner: typeof A, va: Address, to: Address) =>
    signDelegation(
      walletOf(owner),
      buildVoiceDelegation({
        chainId: CHAIN,
        ownerVotingAccount: va,
        ownerWallet: owner.address,
        delegateWallet: to,
        questScope: CONFIG,
      }),
      CHAIN,
    )
  aToB = await voice(A, vaA, B.address)
  aToD = await voice(A, vaA, D.address)
  aToC = await voice(A, vaA, C.address)
  cToD = await voice(C, vaC, D.address)
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({ chainId: CHAIN, carrierWallet: B.address, nextWallet: C.address, parent: aToB, questScope: CONFIG }),
    CHAIN,
  )
})

const T1 = '2026-12-05T10:00:00+00:00'
const T2 = '2026-12-05T11:00:00+00:00'
const T3 = '2026-12-05T12:00:00+00:00'

const ctx = (rows: Row[], disabled: Hex[] = []) => ({
  gql: indexer(rows),
  client: chainReads({ owners, disabled }),
  questScope: CONFIG,
  predicateId: PREDICATE,
})

describe('findCarriedVoices', () => {
  it('finds a voice delegated to the wallet, verified, with its owner and chain', async () => {
    const r = row(aToC, { creator: A.address, fallback: true, at: T1 })
    expect(await findCarriedVoices(ctx([r]), C.address)).toEqual([
      {
        usable: true,
        tripleId: r.tripleId,
        publishedAt: T1,
        delegate: C.address,
        fallback: true,
        owner: A.address,
        chain: [aToC],
      },
    ])
  })

  it('rebuilds a relayed voice’s chain from its parent’s publication', async () => {
    const parent = row(aToB, { creator: A.address, fallback: true, at: T1 })
    const relay = row(bToC, { creator: B.address, at: T2 })
    expect(await findCarriedVoices(ctx([parent, relay]), C.address)).toEqual([
      {
        usable: true,
        tripleId: relay.tripleId,
        publishedAt: T2,
        delegate: C.address,
        fallback: true,
        owner: A.address,
        chain: [bToC, aToB],
      },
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
    ]
    const faults = (await findCarriedVoices(ctx(rows), C.address)).map((v) => (v.usable ? null : v.fault))
    expect(faults).toEqual([
      { kind: 'unreadable' },
      { kind: 'unreadable' },
      { kind: 'other-chain', chainId: 1155 },
      { kind: 'delegate-mismatch', delegate: B.address },
      { kind: 'not-published-by-signer', publisher: B.address, signer: A.address },
      { kind: 'parent-missing' },
    ])
  })

  it('returns a revoked delegation with the chain fault', async () => {
    const r = row(aToC, { creator: A.address, at: T1 })
    expect(await findCarriedVoices(ctx([r], [aToC.hash]), C.address)).toMatchObject([
      { usable: false, fault: { kind: 'chain', fault: { kind: 'disabled', index: 0, hash: aToC.hash } } },
    ])
  })

  it('marks a replaced fallback, and the relays rooted in it, superseded', async () => {
    const rows = [
      row(aToB, { creator: A.address, fallback: true, at: T1 }),
      row(bToC, { creator: B.address, at: T2 }),
      row(aToD, { creator: A.address, fallback: true, at: T3 }),
    ]
    expect(await findCarriedVoices(ctx(rows), B.address)).toMatchObject([
      { usable: false, fault: { kind: 'superseded', by: aToD.hash } },
    ])
    expect(await findCarriedVoices(ctx(rows), C.address)).toMatchObject([
      { usable: false, fault: { kind: 'superseded', by: aToD.hash } },
    ])
    expect(await findCarriedVoices(ctx(rows), D.address)).toMatchObject([{ usable: true, owner: A.address }])
  })

  it('keeps the previous fallback when the newer one is revoked', async () => {
    const rows = [
      row(aToB, { creator: A.address, fallback: true, at: T1 }),
      row(aToD, { creator: A.address, fallback: true, at: T2 }),
    ]
    expect(await findCarriedVoices(ctx(rows, [aToD.hash]), B.address)).toMatchObject([{ usable: true }])
  })

  it('never supersedes a delegation published as not the fallback', async () => {
    const rows = [
      row(aToC, { creator: A.address, fallback: false, at: T1 }),
      row(aToD, { creator: A.address, fallback: true, at: T2 }),
    ]
    expect(await findCarriedVoices(ctx(rows), C.address)).toMatchObject([{ usable: true, fallback: false }])
  })

  it('rejects an indexer response that is not the triples list', async () => {
    const bad = { ...ctx([]), gql: async () => ({ triples: [{ term_id: 'x' }] }) }
    await expect(findCarriedVoices(bad, C.address)).rejects.toThrow()
  })
})

describe('listPublishedBy', () => {
  it('lists what a wallet published, newest first, the replaced fallback superseded', async () => {
    const old = row(aToB, { creator: A.address, fallback: true, at: T1 })
    const current = row(aToD, { creator: A.address, fallback: true, at: T2 })
    const relay = row(bToC, { creator: B.address, at: T3 })
    const listed = await listPublishedBy(ctx([old, current, relay]), A.address)
    expect(listed).toMatchObject([
      { usable: true, tripleId: current.tripleId, delegate: D.address, fallback: true },
      { usable: false, tripleId: old.tripleId, delegate: B.address, fault: { kind: 'superseded', by: aToD.hash } },
    ])
  })
})

describe('currentFallback', () => {
  it('is none while the owner has named no fallback: naming one is optional (ADR 0047)', async () => {
    const current = await currentFallback(ctx([row(aToC, { creator: A.address, at: T1 })]), A.address)
    expect(current).toEqual({ kind: 'none' })
  })

  it('is the latest valid fallback the owner published', async () => {
    const rows = [
      row(aToB, { creator: A.address, fallback: true, at: T1 }),
      row(aToD, { creator: A.address, fallback: true, at: T2 }),
      row(aToC, { creator: A.address, fallback: false, at: T3 }),
    ]
    const current = await currentFallback(ctx(rows), A.address)
    expect(current).toMatchObject({ kind: 'set', voice: { usable: true, delegate: D.address, chain: [aToD] } })
  })

  it('goes back to none when the only fallback is revoked', async () => {
    const rows = [row(aToB, { creator: A.address, fallback: true, at: T1 })]
    expect(await currentFallback(ctx(rows, [aToB.hash]), A.address)).toEqual({ kind: 'none' })
  })
})

describe('fallbacksToDisable: replacing the fallback disables the previous one (ADR 0040)', () => {
  it('waits while the new fallback is not yet the current one: nothing is disabled before it is indexed', async () => {
    const rows = [row(aToB, { creator: A.address, fallback: true, at: T1 })]
    expect(await fallbacksToDisable(ctx(rows), A.address, aToD.hash)).toEqual({ kind: 'pending' })
  })

  it('waits while the new fallback does not verify: the previous one stays current', async () => {
    const rows = [
      row(aToB, { creator: A.address, fallback: true, at: T1 }),
      row(aToD, { creator: A.address, fallback: true, at: T2 }),
    ]
    expect(await fallbacksToDisable(ctx(rows, [aToD.hash]), A.address, aToD.hash)).toEqual({ kind: 'pending' })
  })

  it('lists every previous fallback still live on chain, once, and nothing else', async () => {
    const rows = [
      row(aToB, { creator: A.address, fallback: true, at: T1 }),
      row(aToB, { creator: A.address, fallback: true, at: T1 }), // published twice
      row(aToC, { creator: A.address, fallback: true, at: T2 }), // already disabled
      row(cToD, { creator: A.address, fallback: true, at: T2 }), // C's delegation, not A's to disable
      row(aToD, { creator: A.address, fallback: true, at: T3 }), // the replacement
    ]
    expect(await fallbacksToDisable(ctx(rows, [aToC.hash]), A.address, aToD.hash)).toEqual({
      kind: 'ready',
      disable: [aToB],
    })
  })

  it('never lists a voice delegation published as not the fallback', async () => {
    const rows = [
      row(aToC, { creator: A.address, fallback: false, at: T1 }),
      row(aToD, { creator: A.address, fallback: true, at: T2 }),
    ]
    expect(await fallbacksToDisable(ctx(rows), A.address, aToD.hash)).toEqual({ kind: 'ready', disable: [] })
  })
})

describe('delegationEdges', () => {
  it('builds the live wallet-to-wallet edges findCycle needs', async () => {
    const rows = [
      row(aToB, { creator: A.address, fallback: true, at: T1 }), // superseded below
      row(aToC, { creator: A.address, fallback: true, at: T2 }),
      row(bToC, { creator: B.address, at: T2 }),
      row(cToD, { creator: C.address, fallback: true, at: T2 }), // revoked
      row(aToD, { creator: B.address, at: T3 }), // not published by its signer
      { ...row(aToD, { creator: A.address, at: T3 }), description: 'garbage' },
    ]
    const edges = await delegationEdges(ctx(rows, [cToD.hash]))
    expect(edges).toEqual([
      { from: A.address, to: C.address },
      { from: B.address, to: C.address },
    ])
    expect(findCycle(edges, { from: C.address, to: A.address })).toEqual({
      cycle: true,
      path: [C.address, A.address, C.address],
    })
  })
})
