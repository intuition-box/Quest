// @vitest-environment node
import { decodeAbiParameters, getAddress, size, type Address, type Hex } from 'viem'
import { describe, expect, it } from 'vitest'

import { INTUITION_NETWORKS } from '../intuition/network'
import {
  MAX_TERMS_PER_CALL,
  decodeQuestScopeTerms,
  encodeQuestScopeArgs,
  encodeQuestScopeTerms,
  questScopeCaveat,
  questScopeDeployment,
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
