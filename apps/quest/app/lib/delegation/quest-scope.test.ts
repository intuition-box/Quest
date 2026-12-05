// @vitest-environment node
import { decodeAbiParameters, getAddress, size, type Address, type Hex, type PublicClient } from 'viem'
import { describe, expect, it } from 'vitest'

import { INTUITION_NETWORKS } from '../intuition/network'
import {
  MAX_TERMS_PER_CALL,
  decodeQuestScopeTerms,
  encodeQuestScopeArgs,
  encodeQuestScopeTerms,
  questScopeCaveat,
  questScopeDeployment,
  readQuestScopeWitness,
} from './quest-scope'
import { QUEST_SCOPE_MANIFESTS } from './quest-scope-manifests'

// Placeholders: no QuestScope is deployed anywhere yet; never real ids.
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const QUEST_SCOPE: Address = '0x5555555555555555555555555555555555555555'
const WALLET: Address = '0x1111111111111111111111111111111111111111'
const COLLECTION: Hex = `0x${'c0'.repeat(32)}`

const manifest = {
  chainId: 13579,
  multivault: MULTIVAULT,
  questScope: QUEST_SCOPE.toLowerCase(),
  collectionId: COLLECTION,
}

describe('questScopeDeployment', () => {
  const load = (manifests: Record<number, unknown>, chainId = 13579) =>
    questScopeDeployment(chainId, manifests, { multivault: MULTIVAULT })

  it('says "not deployed" when the chain has no manifest, inventing nothing', () => {
    expect(load({})).toEqual({ kind: 'not-deployed', chainId: 13579 })
    expect(load({ 1155: manifest })).toEqual({ kind: 'not-deployed', chainId: 13579 })
  })

  it('reads the config of a valid manifest, addresses checksummed', () => {
    expect(load({ 13579: manifest })).toEqual({
      kind: 'deployed',
      config: {
        chainId: 13579,
        multivault: MULTIVAULT,
        questScope: getAddress(QUEST_SCOPE),
        collectionId: COLLECTION,
      },
    })
  })

  it('keeps fields the deployment adds beyond the app’s needs out of the config', () => {
    const result = load({ 13579: { ...manifest, deployedAt: 123, bestOfId: COLLECTION, verifier: WALLET } })
    expect(result.kind).toBe('deployed')
    if (result.kind === 'deployed') {
      expect(Object.keys(result.config).sort()).toEqual(['chainId', 'collectionId', 'multivault', 'questScope'])
    }
  })

  it.each([
    ['another chain', { ...manifest, chainId: 1155 }],
    ['a zero QuestScope address', { ...manifest, questScope: '0x0000000000000000000000000000000000000000' }],
    ['a short collection id', { ...manifest, collectionId: '0xc0' }],
    ['a zero collection id', { ...manifest, collectionId: `0x${'00'.repeat(32)}` }],
    ['a missing field', { ...manifest, questScope: undefined }],
    ['another vault', { ...manifest, multivault: '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6' }],
    ['not an object', 'QuestScope'],
  ])('refuses a manifest with %s, saying why', (_label, bad) => {
    const result = load({ 13579: bad })
    expect(result.kind).toBe('invalid')
    if (result.kind === 'invalid') expect(result.reason.length).toBeGreaterThan(0)
  })
})

describe('shipped manifests', () => {
  it('are each valid for their chain and its vault', () => {
    for (const [chainId, json] of Object.entries(QUEST_SCOPE_MANIFESTS)) {
      const network = Object.values(INTUITION_NETWORKS).find((n) => n.chain.id === Number(chainId))
      expect(network, `chain ${chainId} is an Intuition network`).toBeDefined()
      const result = questScopeDeployment(Number(chainId), { [chainId]: json }, { multivault: network!.multivault })
      expect(result.kind, `manifest for ${chainId}`).toBe('deployed')
    }
  })
})

describe('QuestScope terms', () => {
  const terms = { wallet: WALLET, collectionId: COLLECTION }

  it('are abi.encode(address wallet, bytes32 collectionId), 64 bytes (ADR 0048)', () => {
    const encoded = encodeQuestScopeTerms(terms)
    expect(size(encoded)).toBe(64)
    expect(decodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], encoded)).toEqual([WALLET, COLLECTION])
  })

  it('decode back to what was encoded', () => {
    expect(decodeQuestScopeTerms(encodeQuestScopeTerms(terms))).toEqual(terms)
  })

  it('decode to null at any other length, the old 128-byte layout included', () => {
    expect(decodeQuestScopeTerms('0x')).toBeNull()
    expect(decodeQuestScopeTerms(`${encodeQuestScopeTerms(terms)}00`)).toBeNull()
    expect(decodeQuestScopeTerms(`${encodeQuestScopeTerms(terms)}${'00'.repeat(64)}`)).toBeNull()
  })
})

describe('QuestScope args', () => {
  it('are abi.encode(bytes32 questId, bytes32[] entryIds) (ADR 0048)', () => {
    const quest: Hex = `0x${'0a'.repeat(32)}`
    const entries: Hex[] = [`0x${'e1'.repeat(32)}`, `0x${'e2'.repeat(32)}`]
    expect(
      decodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32[]' }], encodeQuestScopeArgs(quest, entries)),
    ).toEqual([quest, entries])
  })

  it('carry at most MAX_TERMS_PER_CALL = 32 entries, as the caveat bounds one execution', () => {
    expect(MAX_TERMS_PER_CALL).toBe(32)
    const quest: Hex = `0x${'0a'.repeat(32)}`
    const entry: Hex = `0x${'e1'.repeat(32)}`
    expect(() => encodeQuestScopeArgs(quest, Array(32).fill(entry))).not.toThrow()
    expect(() => encodeQuestScopeArgs(quest, Array(33).fill(entry))).toThrow(/32/)
    expect(() => encodeQuestScopeArgs(quest, [])).toThrow()
  })
})

describe('questScopeCaveat', () => {
  it('names the deployed QuestScope and signs the owner’s wallet and the collection into its terms', () => {
    const config = { chainId: 13579, multivault: MULTIVAULT, questScope: QUEST_SCOPE, collectionId: COLLECTION }
    expect(questScopeCaveat(config, { wallet: WALLET })).toEqual({
      enforcer: QUEST_SCOPE,
      terms: encodeQuestScopeTerms({ wallet: WALLET, collectionId: COLLECTION }),
      args: '0x',
    })
  })
})

describe('readQuestScopeWitness: the quest and entries behind a vote’s term ids, read on chain (ADR 0051)', () => {
  const QUEST: Hex = `0x${'0a'.repeat(32)}`
  const OTHER_QUEST: Hex = `0x${'0b'.repeat(32)}`
  const BEST_OF: Hex = `0x${'b0'.repeat(32)}`
  const E1: Hex = `0x${'e1'.repeat(32)}`
  const E2: Hex = `0x${'e2'.repeat(32)}`
  const FOR_E1: Hex = `0x${'f1'.repeat(32)}`
  const AGAINST_E2: Hex = `0x${'a2'.repeat(32)}`
  const FOR_OTHER: Hex = `0x${'f3'.repeat(32)}`
  const ATOM: Hex = `0x${'aa'.repeat(32)}`
  const ZERO: Hex = `0x${'00'.repeat(32)}`

  /**
   * The MultiVault at the network boundary: `triple(id)` answers a
   * counter-triple with its triple's atoms and anything else with zeros, as
   * v1.1.0 does (checked on a 13579 fork, ADR 0051).
   */
  const vault = (): Pick<PublicClient, 'readContract'> =>
    ({
      readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args: [Hex] }) => {
        expect(address).toBe(MULTIVAULT)
        expect(functionName).toBe('triple')
        const triples: Record<Hex, [Hex, Hex, Hex]> = {
          [FOR_E1]: [E1, BEST_OF, QUEST],
          [AGAINST_E2]: [E2, BEST_OF, QUEST],
          [FOR_OTHER]: [E1, BEST_OF, OTHER_QUEST],
        }
        return triples[args[0]] ?? [ZERO, ZERO, ZERO]
      },
    }) as unknown as Pick<PublicClient, 'readContract'> // only readContract is reached

  it('names the quest and the entry behind each term id, FOR and AGAINST alike', async () => {
    const witness = await readQuestScopeWitness(vault(), { multivault: MULTIVAULT, termIds: [FOR_E1, AGAINST_E2] })
    expect(witness.kind).toBe('ok')
    if (witness.kind !== 'ok') return
    expect(witness.questId).toBe(QUEST)
    expect([FOR_E1, AGAINST_E2].map(witness.entryOf)).toEqual([E1, E2])
    expect(witness.entryOf(ATOM)).toBeUndefined()
  })

  it('refuses a term id that is not a triple', async () => {
    expect(await readQuestScopeWitness(vault(), { multivault: MULTIVAULT, termIds: [FOR_E1, ATOM] })).toEqual({
      kind: 'not-a-triple',
      termId: ATOM,
    })
  })

  it('refuses term ids of two quests: one vote names one quest in its args', async () => {
    expect(await readQuestScopeWitness(vault(), { multivault: MULTIVAULT, termIds: [FOR_E1, FOR_OTHER] })).toEqual({
      kind: 'mixed-quests',
    })
  })

  it('refuses an empty vote', async () => {
    expect(await readQuestScopeWitness(vault(), { multivault: MULTIVAULT, termIds: [] })).toEqual({ kind: 'empty' })
  })
})
