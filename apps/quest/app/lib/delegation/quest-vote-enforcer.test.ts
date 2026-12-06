// @vitest-environment node
import { decodeAbiParameters, getAddress, size, stringToHex, zeroAddress, type Address, type Hex, type PublicClient } from 'viem'
import { describe, expect, it } from 'vitest'

import { INTUITION_NETWORKS } from '../intuition/network'
import { ENFORCER_MANIFESTS } from './deployments'
import {
  ARGS_ABI,
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
  MAX_TERMS_PER_CALL,
  decodeQuestVoteTerms,
  encodeQuestVoteArgs,
  encodeQuestVoteTerms,
  questVoteCaveat,
  questVoteEnforcerDeployment,
  readEntryWitness,
  readUsedFlags,
  type QuestVoteEnforcerConfig,
} from './quest-vote-enforcer'

// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const ENFORCER: Address = '0x5555555555555555555555555555555555555555'
const WALLET: Address = '0x1111111111111111111111111111111111111111'
const ADMIN: Address = '0x2222222222222222222222222222222222222222'
const COLLECTION: Hex = `0x${'c0'.repeat(32)}`
const BEST_OF: Hex = `0x${'b0'.repeat(32)}`
const STARTS_ON: Hex = `0x${'51'.repeat(32)}`
const ENDS_ON: Hex = `0x${'e0'.repeat(32)}`
const QUEST: Hex = `0x${'0a'.repeat(32)}`

const manifest = {
  chainId: 13579,
  multivault: MULTIVAULT,
  questVoteEnforcer: ENFORCER.toLowerCase(),
  collectionId: COLLECTION,
  bestOfId: BEST_OF,
  startsOnId: STARTS_ON,
  endsOnId: ENDS_ON,
  deployBlock: 123,
}

const config: QuestVoteEnforcerConfig = {
  chainId: 13579,
  multivault: MULTIVAULT,
  enforcer: ENFORCER,
  collectionId: COLLECTION,
  bestOfId: BEST_OF,
  startsOnId: STARTS_ON,
  endsOnId: ENDS_ON,
}

describe('questVoteEnforcerDeployment: the per-chain manifest (ADR 0014)', () => {
  const load = (manifests: Record<number, unknown>, chainId = 13579) =>
    questVoteEnforcerDeployment(chainId, manifests, { multivault: MULTIVAULT })

  it('says "not deployed" when the chain has no manifest, inventing nothing', () => {
    expect(load({})).toEqual({ kind: 'not-deployed', chainId: 13579 })
    expect(load({ 1155: manifest })).toEqual({ kind: 'not-deployed', chainId: 13579 })
  })

  it('reads the config of a valid manifest, addresses checksummed, ids lowercased', () => {
    expect(load({ 13579: { ...manifest, bestOfId: BEST_OF.toUpperCase().replace('0X', '0x') } })).toEqual({
      kind: 'deployed',
      config: { ...config, enforcer: getAddress(ENFORCER) },
      deployBlock: 123n,
      publisher: null,
    })
  })

  it('reads the Quest publisher’s wallet, checksummed, when the manifest names one (ADR 0027)', () => {
    const result = load({ 13579: { ...manifest, publisher: '0x0bca5bd498d089e4585c6e2d02dd73aaae28a234' } })
    expect(result).toMatchObject({ kind: 'deployed', publisher: '0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234' })
    expect(load({ 13579: { ...manifest, publisher: '0x0000000000000000000000000000000000000000' } }).kind).toBe('invalid')
  })

  it('keeps fields the deployment adds (block, owner, admins) out of the config', () => {
    const result = load({ 13579: { ...manifest, owner: WALLET, admins: [ADMIN] } })
    expect(result.kind).toBe('deployed')
    if (result.kind === 'deployed') expect(Object.keys(result.config).sort()).toEqual(Object.keys(config).sort())
  })

  it.each([
    ['another chain', { ...manifest, chainId: 1155 }],
    ['a zero enforcer address', { ...manifest, questVoteEnforcer: zeroAddress }],
    ['no enforcer address', { ...manifest, questVoteEnforcer: undefined }],
    ['a short collection id', { ...manifest, collectionId: '0xc0' }],
    ['a zero best of id', { ...manifest, bestOfId: `0x${'00'.repeat(32)}` }],
    ['a missing ends_on id', { ...manifest, endsOnId: undefined }],
    ['no deployment block, where log scans start', { ...manifest, deployBlock: undefined }],
    ['a negative deployment block', { ...manifest, deployBlock: -1 }],
    ['another vault', { ...manifest, multivault: '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6' }],
    ['not an object', 'QuestVoteEnforcer'],
  ])('refuses a manifest with %s, saying why', (_label, bad) => {
    const result = load({ 13579: bad })
    expect(result.kind).toBe('invalid')
    if (result.kind === 'invalid') expect(result.reason.length).toBeGreaterThan(0)
  })
})

describe('shipped manifests', () => {
  it('are each valid for their chain and its vault', () => {
    for (const [chainId, json] of Object.entries(ENFORCER_MANIFESTS)) {
      const network = Object.values(INTUITION_NETWORKS).find((n) => n.chain.id === Number(chainId))
      expect(network, `chain ${chainId} is an Intuition network`).toBeDefined()
      const result = questVoteEnforcerDeployment(Number(chainId), { [chainId]: json }, { multivault: network!.multivault })
      expect(result.kind, `manifest for ${chainId}`).toBe('deployed')
    }
  })

  it('include the step 2 testnet deployment and none for mainnet 1155 yet', () => {
    expect(questVoteEnforcerDeployment(13579, ENFORCER_MANIFESTS, { multivault: MULTIVAULT }).kind).toBe('deployed')
    expect(questVoteEnforcerDeployment(1155, ENFORCER_MANIFESTS, { multivault: MULTIVAULT }).kind).toBe('not-deployed')
  })
})

describe('the window offsets', () => {
  it('are 3 days and 1 day on every chain (ADR 0008)', () => {
    expect(DELEGATE_OPENS).toBe(259_200n)
    expect(DELEGATE_CLOSES).toBe(86_400n)
  })
})

describe('QuestVoteEnforcer terms (ADR 0008)', () => {
  const terms = { wallet: WALLET, domainId: COLLECTION, capPerQuest: 2n * 10n ** 18n }

  it('are abi.encode(address wallet, bytes32 domainId, uint256 capPerQuest), 96 bytes', () => {
    const encoded = encodeQuestVoteTerms(terms)
    expect(size(encoded)).toBe(96)
    expect(decodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }, { type: 'uint256' }], encoded)).toEqual([
      WALLET,
      COLLECTION,
      terms.capPerQuest,
    ])
  })

  it('decode back to what was encoded', () => {
    expect(decodeQuestVoteTerms(encodeQuestVoteTerms(terms))).toEqual(terms)
  })

  it('decode to null at any other length', () => {
    expect(decodeQuestVoteTerms('0x')).toBeNull()
    expect(decodeQuestVoteTerms(`${encodeQuestVoteTerms(terms)}00`)).toBeNull()
    expect(decodeQuestVoteTerms(encodeQuestVoteTerms(terms).slice(0, 130) as Hex)).toBeNull()
  })
})

describe('QuestVoteEnforcer args (ADR 0008)', () => {
  const E1: Hex = `0x${'e1'.repeat(32)}`
  const E2: Hex = `0x${'e2'.repeat(32)}`

  it('are abi.encode(Args{questId, entryIds, startsOn{timestamp, admin}, endsOn{timestamp, admin}})', () => {
    const args = encodeQuestVoteArgs({
      questId: QUEST,
      entryIds: [E1, E2],
      startsOn: { timestamp: '1796688000', admin: ADMIN },
      endsOn: { timestamp: '1797292799', admin: ADMIN },
    })
    expect(decodeAbiParameters(ARGS_ABI, args)).toEqual([
      {
        questId: QUEST,
        entryIds: [E1, E2],
        startsOn: { timestamp: stringToHex('1796688000'), admin: ADMIN },
        endsOn: { timestamp: stringToHex('1797292799'), admin: ADMIN },
      },
    ])
  })

  it('carry empty witnesses on the owner’s path, which ignores them', () => {
    const [decoded] = decodeAbiParameters(ARGS_ABI, encodeQuestVoteArgs({ questId: QUEST, entryIds: [E1] }))
    expect(decoded.startsOn).toEqual({ timestamp: '0x', admin: zeroAddress })
    expect(decoded.endsOn).toEqual({ timestamp: '0x', admin: zeroAddress })
  })

  it('carry 1 to MAX_TERMS_PER_CALL = 32 entries, as the enforcer bounds one execution', () => {
    expect(MAX_TERMS_PER_CALL).toBe(32)
    expect(() => encodeQuestVoteArgs({ questId: QUEST, entryIds: Array(32).fill(E1) })).not.toThrow()
    expect(() => encodeQuestVoteArgs({ questId: QUEST, entryIds: Array(33).fill(E1) })).toThrow(/32/)
    expect(() => encodeQuestVoteArgs({ questId: QUEST, entryIds: [] })).toThrow()
  })

  it('refuse a witness that is not a timestamp the enforcer parses', () => {
    const bad = { timestamp: '1796688000.5', admin: ADMIN }
    expect(() => encodeQuestVoteArgs({ questId: QUEST, entryIds: [E1], startsOn: bad, endsOn: bad })).toThrow(/timestamp/)
  })
})

describe('questVoteCaveat', () => {
  it('names the deployed enforcer and signs the wallet, domain and cap into its terms', () => {
    const terms = { wallet: WALLET, domainId: QUEST, capPerQuest: 10n ** 18n }
    expect(questVoteCaveat(config, terms)).toEqual({
      enforcer: ENFORCER,
      terms: encodeQuestVoteTerms(terms),
      args: '0x',
    })
  })

  it('refuses a zero wallet or a zero domain: nothing could ever pass', () => {
    expect(() => questVoteCaveat(config, { wallet: zeroAddress, domainId: QUEST, capPerQuest: 1n })).toThrow()
    expect(() => questVoteCaveat(config, { wallet: WALLET, domainId: `0x${'00'.repeat(32)}`, capPerQuest: 1n })).toThrow()
  })
})

describe('readEntryWitness: the quest and entries behind a vote’s term ids, read on chain', () => {
  const OTHER_QUEST: Hex = `0x${'0b'.repeat(32)}`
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
   * v1.1.0 does (checked by the fork test).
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
    const witness = await readEntryWitness(vault(), { multivault: MULTIVAULT, termIds: [FOR_E1, AGAINST_E2] })
    expect(witness.kind).toBe('ok')
    if (witness.kind !== 'ok') return
    expect(witness.questId).toBe(QUEST)
    expect([FOR_E1, AGAINST_E2].map(witness.entryOf)).toEqual([E1, E2])
    expect(witness.entryOf(ATOM)).toBeUndefined()
  })

  it('refuses a term id that is not a triple', async () => {
    expect(await readEntryWitness(vault(), { multivault: MULTIVAULT, termIds: [FOR_E1, ATOM] })).toEqual({
      kind: 'not-a-triple',
      termId: ATOM,
    })
  })

  it('refuses term ids of two quests: the args carry one', async () => {
    expect(await readEntryWitness(vault(), { multivault: MULTIVAULT, termIds: [FOR_E1, FOR_OTHER] })).toEqual({
      kind: 'mixed-quests',
    })
  })

  it('refuses an empty vote', async () => {
    expect(await readEntryWitness(vault(), { multivault: MULTIVAULT, termIds: [] })).toEqual({ kind: 'empty' })
  })
})

describe('readUsedFlags: the use flags of delegations on a quest (ADR 0004)', () => {
  const H1: Hex = `0x${'01'.repeat(32)}`
  const H2: Hex = `0x${'02'.repeat(32)}`

  it('reads isUsed(DelegationManager, hash, quest) on the enforcer for each hash', async () => {
    const calls: unknown[][] = []
    const client = {
      readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args: unknown[] }) => {
        expect(address).toBe(ENFORCER)
        expect(functionName).toBe('isUsed')
        calls.push(args)
        return args[1] === H2
      },
    } as unknown as Pick<PublicClient, 'readContract'> // only readContract is reached
    const flags = await readUsedFlags(client, { config, questId: QUEST, hashes: [H1, H2] })
    expect(flags).toEqual({ [H1]: false, [H2]: true })
    expect(calls).toEqual([
      ['0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3', H1, QUEST],
      ['0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3', H2, QUEST],
    ])
  })
})
