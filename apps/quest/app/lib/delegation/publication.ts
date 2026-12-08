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
import type { GraphqlRequest } from '../quest/schedule'
import type { SignedDelegation } from './signing'
import type { WalletCall } from './voting-account'

/**
 * Publication of a signed delegation or relay on the graph
 * (spec/plan/quest-delegation.md "Delegations", ADRs 0004, 0014): a pinned
 * Thing whose description carries the delegation, linked to the delegate's
 * account atom by `(delegation, <delegates to>, account)`.
 */

/** The predicate's label, a placeholder until Jérémy names it (plan, open point 1). */
export const DELEGATES_TO_LABEL = 'delegates to'

/** The fields the app's pin route takes, all present (intuition skill). */
export type PinnableDelegation = { name: string; description: string; image: string; url: string }

/** Pins a Thing and returns its `ipfs://` URI; the hooks pass the app's pin route. */
export type PinThing = (thing: PinnableDelegation) => Promise<string>

/**
 * A published delegation and the chain it was signed for. A delegation names
 * accounts, not wallets (`delegation-manager.ts`): the publication says whose
 * they are, and readers check it by deriving the accounts again.
 */
export type Publication = {
  chainId: number
  delegation: SignedDelegation
  /** The wallet that owns the delegator: its voting account for a manager link, its delegation manager otherwise. */
  delegatorWallet: Address
  /** The wallet whose delegation manager is the delegate; the claim points at its account atom. */
  delegateWallet: Address
}

const PAYLOAD_TYPE = 'quest-delegation'
/** 2: delegations name delegation manager accounts, and the payload the wallets behind them. */
const PAYLOAD_VERSION = 2

const isRoot = (delegation: Delegation) => delegation.authority.toLowerCase() === ROOT_AUTHORITY.toLowerCase()

/** The Thing the app pins for a signed delegation; `args` and the hash stay out (ADR 0014). */
export function encodePublication({ chainId, delegation, delegatorWallet, delegateWallet }: Publication): PinnableDelegation {
  if (delegation.signature === '0x') throw new Error('Only a signed delegation is published')
  const hash = getDelegationHashOffchain(delegation)
  const payload = {
    type: PAYLOAD_TYPE,
    version: PAYLOAD_VERSION,
    chainId,
    wallets: { delegator: getAddress(delegatorWallet), delegate: getAddress(delegateWallet) },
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
    name: `Quest ${isRoot(delegation) ? 'delegation manager link' : 'delegation'} ${hash}`,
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
  wallets: z.object({ delegator: address, delegate: address }),
  delegation: z.object({
    delegate: address,
    delegator: address,
    authority: bytes32,
    caveats: z.array(z.object({ enforcer: address, terms: hex })),
    salt: hex,
    signature,
  }),
})

/** The publication a pinned description carries, or null when it is not one (`unreadable`). */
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
  const { chainId, wallets, delegation: raw } = parsed.data
  // every hex field was checked by the schema above
  const delegation: Delegation = {
    delegate: raw.delegate,
    delegator: raw.delegator,
    authority: raw.authority as Hex,
    caveats: raw.caveats.map((c) => ({ enforcer: c.enforcer, terms: c.terms as Hex, args: '0x' as Hex })),
    salt: raw.salt as Hex,
    signature: raw.signature as Hex,
  }
  return {
    chainId,
    delegation: { ...delegation, hash: getDelegationHashOffchain(delegation) },
    delegatorWallet: wallets.delegator,
    delegateWallet: wallets.delegate,
  }
}

export type DelegatesTo = { kind: 'found'; predicateId: Hex } | { kind: 'predicate-missing'; label: string }

const atomsByLabelSchema = z.object({
  atoms: z.array(z.object({ term_id: bytes32, type: z.string() })),
})

/**
 * The `delegates to` predicate's term_id, resolved at runtime as the app
 * resolves its other predicates (`findCanonicalAtomByLabel`): a structured
 * atom with the exact label, most used first; a plain-string atom does not
 * count. None is `predicate-missing`: the app never invents an id (plan, open point 1).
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

/** What each publishing call creates, in the order of `calls`. */
export type PublishPart =
  | { kind: 'atoms'; atoms: Array<'delegation' | 'account'> }
  | { kind: 'triple' }

export type PublishPlan =
  | { kind: 'ready'; calls: WalletCall[]; parts: PublishPart[]; delegationAtomId: Hex; tripleId: Hex }
  | { kind: 'pin-failed'; reason: string }

/**
 * The signer's transactions that publish `publication`: pin the payload, then
 * `createAtoms` (the delegation atom and, if missing, the delegate's account
 * atom, its data the checksummed address) and `createTriples`, each at the
 * cost read on chain and previewed first; existing terms are skipped
 * (intuition skill, ADR 0014). A failed pin sends nothing.
 */
export async function preparePublication({
  client,
  pin,
  multivault,
  predicateId,
  publication,
  stake = 0n,
}: {
  client: Pick<PublicClient, 'readContract'>
  pin: PinThing
  multivault: Address
  predicateId: Hex
  publication: Publication
  /** Deposited on the triple on top of its cost, so its creator holds a position (the Quest publisher, ADR 0027). */
  stake?: bigint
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
  // the claim points at the delegate's wallet, where people look, not at its manager account
  const atomDatas = [stringToHex(uri), stringToHex(getAddress(publication.delegateWallet))]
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
    await client.readContract({ ...preview, functionName: 'previewTripleCreate', args: [tripleId, tripleCost + stake] })
  }

  const calls: WalletCall[] = []
  const parts: PublishPart[] = []
  if (missing.length > 0) {
    parts.push({
      kind: 'atoms',
      atoms: (['delegation', 'account'] as const).filter((_, i) => ![delegationExists, accountExists][i]),
    })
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
    parts.push({ kind: 'triple' })
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'createTriples',
        args: [[delegationAtomId], [predicateId], [accountAtomId], [tripleCost + stake]],
      }),
      value: tripleCost + stake,
    })
  }
  return { kind: 'ready', calls, parts, delegationAtomId, tripleId }
}
