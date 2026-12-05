import { ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  encodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  parseAbi,
  size,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { z } from 'zod'

import { multivaultV2Abi } from '../intuition/abi'
import { GET_ATOMS_BY_LABEL } from '../intuition/queries'
import type { SignedDelegation } from './self-delegation'
import type { WalletCall } from './voting-account'

/**
 * Publication of a signed voice delegation or relay on the graph (ADR 0032,
 * ADR 0037): a pinned Thing whose description carries the delegation, linked
 * to the delegate's account atom by `(delegation, <delegates to>, account)`.
 */

/** The predicate's label, a placeholder until Jérémy names it (spec Q6). */
export const DELEGATES_TO_LABEL = 'delegates to'

/** A GraphQL read on the Intuition indexer; the hooks pass `gqlRequest`. */
export type GraphqlRequest = (query: string, variables: Record<string, unknown>) => Promise<unknown>

/** The fields the app's pin route takes, all present (intuition skill). */
export type PinnableDelegation = { name: string; description: string; image: string; url: string }

/** Pins a Thing and returns its `ipfs://` URI; the hooks pass the app's pin route. */
export type PinThing = (thing: PinnableDelegation) => Promise<string>

/** A published delegation: which chain it was signed for, and whether it names the owner's fallback delegate. */
export type Publication = { chainId: number; fallback: boolean; delegation: SignedDelegation }

const PAYLOAD_TYPE = 'quest-voice-delegation'
const PAYLOAD_VERSION = 1

const isRelay = (delegation: Delegation) => delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase()

/** The Thing the app pins for a signed delegation; `args` and the hash stay out (ADR 0037). */
export function encodePublication({ chainId, fallback, delegation }: Publication): PinnableDelegation {
  if (delegation.signature === '0x') throw new Error('Only a signed delegation is published')
  if (fallback && isRelay(delegation)) throw new Error('A relay is never the owner’s fallback delegation')
  const hash = getDelegationHashOffchain(delegation)
  const payload = {
    type: PAYLOAD_TYPE,
    version: PAYLOAD_VERSION,
    chainId,
    fallback,
    delegation: {
      delegate: delegation.delegate,
      delegator: delegation.delegator,
      authority: delegation.authority,
      caveats: delegation.caveats.map(({ enforcer, terms }) => ({ enforcer, terms })),
      salt: delegation.salt,
      signature: delegation.signature,
    },
  }
  return {
    name: `Quest voice ${isRelay(delegation) ? 'relay' : 'delegation'} ${hash}`,
    description: JSON.stringify(payload),
    image: '',
    url: '',
  }
}

const hex = z.string().refine((v) => isHex(v), 'not hex')
const signature = hex.refine((v) => v.length > 2, 'empty signature')
const bytes32 = hex.refine((v) => size(v as Hex) === 32, 'not 32 bytes') // refined to hex just above
const address = z
  .string()
  .refine((v) => isAddress(v), 'not an address')
  .transform((v) => getAddress(v))

const payloadSchema = z.object({
  type: z.literal(PAYLOAD_TYPE),
  version: z.literal(PAYLOAD_VERSION),
  chainId: z.number().int().positive(),
  fallback: z.boolean(),
  delegation: z.object({
    delegate: address,
    delegator: address,
    authority: bytes32,
    caveats: z.array(z.object({ enforcer: address, terms: hex })),
    salt: hex,
    signature,
  }),
})

/** The publication a pinned description carries, or null when it is not one (ADR 0037: `unreadable`). */
export function decodePublication(description: string | null | undefined): Publication | null {
  if (!description) return null
  let json: unknown
  try {
    json = JSON.parse(description)
  } catch {
    return null
  }
  const parsed = payloadSchema.safeParse(json)
  if (!parsed.success) return null
  const { chainId, fallback, delegation: raw } = parsed.data
  // every hex field was checked by the schema above
  const delegation: Delegation = {
    delegate: raw.delegate,
    delegator: raw.delegator,
    authority: raw.authority as Hex,
    caveats: raw.caveats.map((c) => ({ enforcer: c.enforcer, terms: c.terms as Hex, args: '0x' as Hex })),
    salt: raw.salt as Hex,
    signature: raw.signature as Hex,
  }
  return { chainId, fallback, delegation: { ...delegation, hash: getDelegationHashOffchain(delegation) } }
}

export type DelegatesTo = { kind: 'found'; predicateId: Hex } | { kind: 'predicate-missing'; label: string }

const atomsByLabelSchema = z.object({
  atoms: z.array(z.object({ term_id: bytes32, type: z.string() })),
})

/**
 * The `delegates to` predicate's term_id, resolved at runtime as the app
 * resolves its other predicates (`findCanonicalAtomByLabel`): a structured
 * atom with the exact label, most used first; a plain-string atom does not
 * count. None is `predicate-missing`: the app never invents an id (spec Q6).
 */
export async function resolveDelegatesTo(gql: GraphqlRequest): Promise<DelegatesTo> {
  const { atoms } = atomsByLabelSchema.parse(await gql(GET_ATOMS_BY_LABEL, { label: DELEGATES_TO_LABEL, limit: 10 }))
  const atom = atoms.find((a) => a.type !== 'TextObject')
  // refined to 32-byte hex by the schema
  return atom ? { kind: 'found', predicateId: atom.term_id as Hex } : { kind: 'predicate-missing', label: DELEGATES_TO_LABEL }
}

const previewAbi = parseAbi([
  'function previewAtomCreate(bytes32 termId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFixedFees, uint256 assetsAfterFees)',
  'function previewTripleCreate(bytes32 termId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFixedFees, uint256 assetsAfterFees)',
])

export type PublishPlan =
  | { kind: 'ready'; calls: WalletCall[]; delegationAtomId: Hex; tripleId: Hex }
  | { kind: 'pin-failed'; reason: string }

/**
 * The signer's transactions that publish `publication`: pin the payload, then
 * `createAtoms` (the delegation atom and, if missing, the delegate's account
 * atom, its data the checksummed address) and `createTriples`, each at the
 * cost read on chain and previewed first; existing terms are skipped
 * (intuition skill, ADR 0037). A failed pin sends nothing.
 */
export async function preparePublication({
  client,
  pin,
  multivault,
  predicateId,
  publication,
}: {
  client: Pick<PublicClient, 'readContract'>
  pin: PinThing
  multivault: Address
  predicateId: Hex
  publication: Publication
}): Promise<PublishPlan> {
  const thing = encodePublication(publication)
  let uri: string
  try {
    uri = await pin(thing)
  } catch (error) {
    return { kind: 'pin-failed', reason: error instanceof Error ? error.message : String(error) }
  }
  if (!uri.startsWith('ipfs://')) return { kind: 'pin-failed', reason: 'The pin returned no ipfs:// URI' }

  const vault = { address: multivault, abi: multivaultV2Abi } as const
  const atomDatas = [stringToHex(uri), stringToHex(getAddress(publication.delegation.delegate))]
  const [atomCost, tripleCost, ...atomIds] = await Promise.all([
    client.readContract({ ...vault, functionName: 'getAtomCost' }),
    client.readContract({ ...vault, functionName: 'getTripleCost' }),
    ...atomDatas.map((data) => client.readContract({ ...vault, functionName: 'calculateAtomId', args: [data] })),
  ])
  const [delegationAtomId, accountAtomId] = atomIds
  const tripleId = await client.readContract({
    ...vault,
    functionName: 'calculateTripleId',
    args: [delegationAtomId, predicateId, accountAtomId],
  })
  const [delegationExists, accountExists, tripleExists] = await Promise.all(
    [delegationAtomId, accountAtomId, tripleId].map((id) =>
      client.readContract({ ...vault, functionName: 'isTermCreated', args: [id] }),
    ),
  )

  const missing = atomDatas.filter((_, i) => ![delegationExists, accountExists][i])
  const missingIds = atomIds.filter((_, i) => ![delegationExists, accountExists][i])
  const preview = { address: multivault, abi: previewAbi } as const
  for (const id of missingIds) {
    await client.readContract({ ...preview, functionName: 'previewAtomCreate', args: [id, atomCost] })
  }
  if (!tripleExists) {
    await client.readContract({ ...preview, functionName: 'previewTripleCreate', args: [tripleId, tripleCost] })
  }

  const calls: WalletCall[] = []
  if (missing.length > 0) {
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'createAtoms',
        args: [missing, missing.map(() => atomCost)],
      }),
      value: atomCost * BigInt(missing.length),
    })
  }
  if (!tripleExists) {
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'createTriples',
        args: [[delegationAtomId], [predicateId], [accountAtomId], [tripleCost]],
      }),
      value: tripleCost,
    })
  }
  return { kind: 'ready', calls, delegationAtomId, tripleId }
}
