// @vitest-environment node
import {
  concat,
  createWalletClient,
  custom,
  decodeFunctionData,
  getAddress,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { beforeAll, describe, expect, it } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import {
  DELEGATES_TO_LABEL,
  decodePublication,
  encodePublication,
  preparePublication,
  resolveDelegatesTo,
  type PinThing,
} from './publication'
import type { GraphqlRequest } from '../quest/schedule'
import { buildDelegation, buildRelay } from './delegations'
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

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({ request: async () => { throw new Error('no network in this test') } }),
  })

let aToB: SignedDelegation
let bToC: SignedDelegation

/** A publication names the wallets behind the delegation's accounts; these tests only encode them. */
const pub = (delegation: SignedDelegation, from: typeof A = A, to: typeof A = B) => ({
  chainId: CHAIN,
  delegation,
  delegatorWallet: from.address,
  delegateWallet: to.address,
})

beforeAll(async () => {
  const vaA = (await deriveVotingAccount(CHAIN, A.address)).address
  aToB = await signDelegation(
    walletOf(A),
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: vaA,
      ownerWallet: A.address,
      delegateWallet: B.address,
      domainId: CONFIG.collectionId,
      capPerQuest: 10n ** 18n,
      expiresAt: 1_900_000_000n,
    }),
    CHAIN,
  )
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({ config: CONFIG, parent: aToB, carrierWallet: B.address, nextWallet: C.address }),
    CHAIN,
  )
})

describe('encodePublication / decodePublication', () => {
  it('round-trips a signed delegation, hash recomputed', () => {
    const thing = encodePublication(pub(aToB))
    expect(thing.name).toBe(`Quest delegation manager link ${aToB.hash}`)
    expect(thing.image).toBe('')
    expect(thing.url).toBe('')
    expect(decodePublication(thing.description)).toEqual(pub(aToB))
  })

  it('names what stands on another delegation a delegation and keeps it under the pin route’s 5000 characters', () => {
    const thing = encodePublication(pub(bToC, B, C))
    expect(thing.name).toBe(`Quest delegation ${bToC.hash}`)
    expect(thing.description.length).toBeLessThanOrEqual(5000)
    expect(decodePublication(thing.description)).toEqual(pub(bToC, B, C))
  })

  it('leaves the redeemer’s args and the stored hash out of the payload', () => {
    const withArgs = { ...aToB, caveats: aToB.caveats.map((c) => ({ ...c, args: '0x1234' as Hex })) }
    const { description } = encodePublication(pub(withArgs))
    expect(description).not.toContain('1234')
    expect(description).not.toContain('"hash"')
    expect(decodePublication(description)?.delegation.caveats.every((c) => c.args === '0x')).toBe(true)
  })

  it('refuses to publish an unsigned delegation', () => {
    expect(() => encodePublication(pub({ ...aToB, signature: '0x' }))).toThrow()
  })

  it('reads anything else as unreadable (null)', () => {
    const good = JSON.parse(encodePublication(pub(aToB)).description)
    const bad: unknown[] = [
      null,
      undefined,
      '',
      'not json',
      '[]',
      JSON.stringify({ ...good, type: 'something-else' }),
      JSON.stringify({ ...good, version: 1 }),
      JSON.stringify({ ...good, wallets: { delegator: 'A', delegate: good.wallets.delegate } }),
      JSON.stringify({ ...good, wallets: undefined }),
      JSON.stringify({ ...good, chainId: -1 }),
      JSON.stringify({ ...good, delegation: { ...good.delegation, delegate: 'B' } }),
      JSON.stringify({ ...good, delegation: { ...good.delegation, signature: '0x' } }),
      JSON.stringify({ ...good, delegation: { ...good.delegation, caveats: [{ enforcer: CONFIG.enforcer }] } }),
    ]
    for (const description of bad) {
      expect(decodePublication(description as string | null | undefined)).toBeNull()
    }
  })
})

/** The indexer at the network boundary: atoms by label. */
const graphWithAtoms =
  (atoms: Array<{ term_id: string; type: string }>): GraphqlRequest =>
  async (_query, variables) => {
    expect(variables).toMatchObject({ label: DELEGATES_TO_LABEL })
    return {
      atoms: atoms.map((a) => ({ ...a, label: DELEGATES_TO_LABEL, image: null, data: 'ipfs://x', created_at: 'now', creator_id: A.address })),
    }
  }

describe('resolveDelegatesTo', () => {
  it('resolves the predicate’s term_id at runtime, a structured atom before a plain string', async () => {
    const gql = graphWithAtoms([
      { term_id: `0x${'01'.repeat(32)}`, type: 'TextObject' },
      { term_id: PREDICATE, type: 'Thing' },
    ])
    expect(await resolveDelegatesTo(gql)).toEqual({ kind: 'found', predicateId: PREDICATE })
  })

  it('is predicate-missing when no structured atom carries the label (plan, open point 1)', async () => {
    expect(await resolveDelegatesTo(graphWithAtoms([]))).toEqual({ kind: 'predicate-missing', label: DELEGATES_TO_LABEL })
    expect(await resolveDelegatesTo(graphWithAtoms([{ term_id: PREDICATE, type: 'TextObject' }]))).toEqual({
      kind: 'predicate-missing',
      label: DELEGATES_TO_LABEL,
    })
  })

  it('rejects a response that is not the atoms list', async () => {
    await expect(resolveDelegatesTo(async () => ({ atoms: [{ term_id: 'nope' }] }))).rejects.toThrow()
  })
})

const ATOM_COST = 1_000_000_001_000_000n
const TRIPLE_COST = 1_000_000_002_000_000n
const atomIdOf = (data: Hex) => keccak256(data)

/** MultiVault reads at the network boundary; `existing` are the term ids already created. */
const vaultReads = (existing: Hex[] = []) => {
  const previews: Array<{ functionName: string; args: readonly unknown[] }> = []
  const client = {
    readContract: async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address
      functionName: string
      args?: readonly unknown[]
    }) => {
      expect(address).toBe(CONFIG.multivault)
      switch (functionName) {
        case 'getAtomCost':
          return ATOM_COST
        case 'getTripleCost':
          return TRIPLE_COST
        case 'calculateAtomId':
          return atomIdOf(args[0] as Hex) // the atom data
        case 'calculateTripleId':
          return keccak256(concat(args as Hex[])) // subject, predicate, object
        case 'isTermCreated':
          return existing.includes(args[0] as Hex) // the term id
        case 'previewAtomCreate':
        case 'previewTripleCreate':
          previews.push({ functionName, args })
          return [0n, 0n, 0n]
        default:
          throw new Error(`unexpected read ${functionName}`)
      }
    },
  } as unknown as PublicClient // only `readContract` is reached
  return { client, previews }
}

const URI = 'ipfs://bafkreidelegation'

describe('preparePublication', () => {
  const prepare = (client: PublicClient, pin: PinThing = async () => URI) =>
    preparePublication({
      client,
      pin,
      multivault: CONFIG.multivault,
      predicateId: PREDICATE,
      publication: pub(aToB),
    })

  const delegationAtom = atomIdOf(stringToHex(URI))
  const accountAtom = atomIdOf(stringToHex(getAddress(B.address)))
  const tripleId = keccak256(concat([delegationAtom, PREDICATE, accountAtom]))

  it('pins the payload as a Thing, then creates the atoms and the triple at the costs read on chain', async () => {
    const pinned: unknown[] = []
    const { client, previews } = vaultReads()
    const plan = await prepare(client, async (thing) => {
      pinned.push(thing)
      return URI
    })
    expect(pinned).toEqual([encodePublication(pub(aToB))])
    expect(plan).toMatchObject({ kind: 'ready', delegationAtomId: delegationAtom, tripleId })
    if (plan.kind !== 'ready') return

    const [atoms, triple] = plan.calls
    expect(plan.calls).toHaveLength(2)
    expect(atoms.to).toBe(CONFIG.multivault)
    expect(atoms.value).toBe(2n * ATOM_COST)
    expect(decodeFunctionData({ abi: multivaultV2Abi, data: atoms.data! })).toEqual({
      functionName: 'createAtoms',
      args: [[stringToHex(URI), stringToHex(getAddress(B.address))], [ATOM_COST, ATOM_COST]],
    })
    expect(triple.value).toBe(TRIPLE_COST)
    expect(decodeFunctionData({ abi: multivaultV2Abi, data: triple.data! })).toEqual({
      functionName: 'createTriples',
      args: [[delegationAtom], [PREDICATE], [accountAtom], [TRIPLE_COST]],
    })
    // every creation is previewed at the exact assets it sends (intuition skill)
    expect(previews).toEqual([
      { functionName: 'previewAtomCreate', args: [delegationAtom, ATOM_COST] },
      { functionName: 'previewAtomCreate', args: [accountAtom, ATOM_COST] },
      { functionName: 'previewTripleCreate', args: [tripleId, TRIPLE_COST] },
    ])
  })

  it('skips the delegate’s account atom when it exists', async () => {
    const plan = await prepare(vaultReads([accountAtom]).client)
    if (plan.kind !== 'ready') throw new Error('expected a plan')
    expect(plan.calls[0].value).toBe(ATOM_COST)
    expect(decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[0].data! }).args).toEqual([
      [stringToHex(URI)],
      [ATOM_COST],
    ])
  })

  it('sends only the triple when both atoms exist, nothing when the triple exists too', async () => {
    const onlyTriple = await prepare(vaultReads([accountAtom, delegationAtom]).client)
    if (onlyTriple.kind !== 'ready') throw new Error('expected a plan')
    expect(onlyTriple.calls.map((c) => decodeFunctionData({ abi: multivaultV2Abi, data: c.data! }).functionName)).toEqual([
      'createTriples',
    ])
    const nothing = await prepare(vaultReads([accountAtom, delegationAtom, tripleId]).client)
    expect(nothing).toMatchObject({ kind: 'ready', calls: [] })
  })

  it('is pin-failed when the pin route fails or returns no ipfs:// URI, with no transaction', async () => {
    const { client } = vaultReads()
    expect(
      await prepare(client, async () => {
        throw new Error('Could not save: HTTP 401')
      }),
    ).toEqual({ kind: 'pin-failed', reason: 'Could not save: HTTP 401' })
    expect(await prepare(client, async () => 'https://example.com/x')).toEqual({
      kind: 'pin-failed',
      reason: 'The pin returned no ipfs:// URI',
    })
  })
})
