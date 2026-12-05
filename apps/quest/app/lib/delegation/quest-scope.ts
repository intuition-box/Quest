import type { Caveat } from '@metamask/smart-accounts-kit'
import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  isAddress,
  isHex,
  size,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { z } from 'zod'

import { multivaultV2Abi } from '../intuition/abi'

/**
 * `QuestScope`, the caveat of spec ch. 5.5: its per-chain deployment, read
 * from a manifest (ADR 0033), and the byte layout of its terms and args
 * (ADR 0048).
 */

/** `QuestScope.MAX_TERMS_PER_CALL`: term ids one execution may name (ADR 0048). */
export const MAX_TERMS_PER_CALL = 32

/** What the app needs of a chain's `QuestScope` deployment to sign delegations against it. */
export type QuestScopeConfig = {
  chainId: number
  /** The MultiVault `QuestScope` was deployed against: every vote targets it. */
  multivault: Address
  questScope: Address
  /** The `Intuition.box Quest` atom: `(quest, best of, collection)` makes a quest. */
  collectionId: Hex
}

export type QuestScopeDeployment =
  | { kind: 'deployed'; config: QuestScopeConfig }
  | { kind: 'not-deployed'; chainId: number }
  | { kind: 'invalid'; chainId: number; reason: string }

const nonZeroAddress = z
  .string()
  .refine((v) => isAddress(v), 'not an address')
  .refine((v) => v.toLowerCase() !== zeroAddress, 'zero address')
  // refined to an address just above
  .transform((v) => getAddress(v as Address))

const termId = z
  .string()
  .refine((v) => isHex(v) && size(v) === 32, 'not a 32-byte term id')
  .refine((v) => v.toLowerCase() !== zeroHash, 'zero term id')
  // refined to 32-byte hex just above
  .transform((v) => v.toLowerCase() as Hex)

/** The fields the app reads; a deployment may record more (constructor ids, block). */
const manifestSchema = z.object({
  chainId: z.number().int().positive(),
  multivault: nonZeroAddress,
  questScope: nonZeroAddress,
  collectionId: termId,
})

/**
 * The `QuestScope` deployment of `chainId`, from the manifests shipped with
 * the app (keyed by chain id). No manifest means not deployed: the app keeps
 * signing without `QuestScope` rather than invent an address (ADR 0033).
 */
export function questScopeDeployment(
  chainId: number,
  manifests: Readonly<Record<number, unknown>>,
  { multivault }: { multivault: Address },
): QuestScopeDeployment {
  if (!(chainId in manifests)) return { kind: 'not-deployed', chainId }
  const parsed = manifestSchema.safeParse(manifests[chainId])
  if (!parsed.success) {
    const reason = parsed.error.issues.map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`).join('; ')
    return { kind: 'invalid', chainId, reason }
  }
  const config = parsed.data
  if (config.chainId !== chainId) {
    return { kind: 'invalid', chainId, reason: `manifest names chain ${config.chainId}` }
  }
  if (config.multivault !== getAddress(multivault)) {
    return { kind: 'invalid', chainId, reason: `QuestScope was deployed against vault ${config.multivault}` }
  }
  return { kind: 'deployed', config }
}

export type QuestScopeTerms = { wallet: Address; collectionId: Hex }

const TERMS_ABI = [{ type: 'address' }, { type: 'bytes32' }] as const
const ARGS_ABI = [{ type: 'bytes32' }, { type: 'bytes32[]' }] as const
/** Two ABI words: any other length is refused by the caveat. */
const TERMS_LENGTH = 64

export function encodeQuestScopeTerms({ wallet, collectionId }: QuestScopeTerms): Hex {
  return encodeAbiParameters(TERMS_ABI, [wallet, collectionId])
}

/** The terms, or null when they are not the 64 bytes the caveat accepts. */
export function decodeQuestScopeTerms(terms: Hex): QuestScopeTerms | null {
  if (!isHex(terms) || size(terms) !== TERMS_LENGTH) return null
  const [wallet, collectionId] = decodeAbiParameters(TERMS_ABI, terms)
  return { wallet, collectionId }
}

/**
 * The redeemer's witnesses: the quest, and the entry atom behind each term id,
 * in order. One execution names 1 to `MAX_TERMS_PER_CALL` term ids; anything
 * else would revert, so it is a programming error here.
 */
export function encodeQuestScopeArgs(questId: Hex, entryIds: readonly Hex[]): Hex {
  if (entryIds.length === 0 || entryIds.length > MAX_TERMS_PER_CALL) {
    throw new Error(`One execution names 1 to ${MAX_TERMS_PER_CALL} term ids, not ${entryIds.length}`)
  }
  return encodeAbiParameters(ARGS_ABI, [questId, entryIds])
}

export type QuestScopeWitnessRead =
  | { kind: 'ok'; questId: Hex; entryOf: (termId: Hex) => Hex | undefined }
  | { kind: 'empty' }
  | { kind: 'not-a-triple'; termId: Hex }
  | { kind: 'mixed-quests' }

/**
 * The redeemer's witnesses for a vote, read on chain (ADR 0051): each term id
 * is `(entry, best of, quest)` or its counter-triple, and the MultiVault's
 * `triple(id)` returns the atoms of either (zeros for anything else). All the
 * term ids must name one quest: the args carry one. Whether the predicate is
 * `best of` and the quest is in the collection, `QuestScope` checks itself.
 */
export async function readQuestScopeWitness(
  client: Pick<PublicClient, 'readContract'>,
  { multivault, termIds }: { multivault: Address; termIds: readonly Hex[] },
): Promise<QuestScopeWitnessRead> {
  if (termIds.length === 0) return { kind: 'empty' }
  const atoms = await Promise.all(
    termIds.map((termId) =>
      client.readContract({ address: multivault, abi: multivaultV2Abi, functionName: 'triple', args: [termId] }),
    ),
  )
  const missing = atoms.findIndex(([entry]) => entry === zeroHash)
  if (missing >= 0) return { kind: 'not-a-triple', termId: termIds[missing] }
  const questId = atoms[0][2]
  if (atoms.some(([, , quest]) => quest.toLowerCase() !== questId.toLowerCase())) return { kind: 'mixed-quests' }
  const entries = new Map(termIds.map((termId, i) => [termId.toLowerCase(), atoms[i][0]]))
  return { kind: 'ok', questId, entryOf: (termId) => entries.get(termId.toLowerCase()) }
}

/** The `QuestScope` caveat for a voice owned by `wallet`; args are set at redemption. */
export function questScopeCaveat(config: QuestScopeConfig, { wallet }: { wallet: Address }): Caveat {
  return {
    enforcer: config.questScope,
    terms: encodeQuestScopeTerms({ wallet, collectionId: config.collectionId }),
    args: '0x',
  }
}
