// @vitest-environment node
import { isAddressEqual, type Address, type Hex, type PublicClient } from 'viem'
import { beforeEach, describe, expect, it } from 'vitest'

import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { FRAMEWORK } from '@lib/delegation/framework'
import { INTUITION } from '@lib/intuition/network'

import { CHAIN, DELEGATE, net, OTHER, OWNER, PREDICATE, publishDelegation, publishRelay, resetNet } from '../../../tests/delegation-harness'
import { EMPTY_STATE, runPass, type NotifierDeps, type NotifierState } from './notifier'

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault)
if (deployment.kind !== 'deployed') throw new Error('the testnet manifest ships with the app')
const config = deployment.config

const hex = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`
const [QUEST, TX, T1, K1] = [10, 20, 31, 32].map(hex)
const ADMIN: Address = '0x9999999999999999999999999999999999999999'
const DAY = 86_400
const START = 1_800_000_000

/** The network of one test: the chain's head and logs, the indexer's quests and publications, and what Discord received. */
const world = {
  head: 1000n,
  now: BigInt(START),
  used: [] as Array<{ block: bigint; tx: Hex; questId: Hex; wallet: Address; redeemer: Address }>,
  deposits: [] as Array<{ block: bigint; tx: Hex; receiver: Address; termId: Hex; assets: bigint }>,
  logQueries: [] as Array<{ fromBlock: bigint; toBlock: bigint }>,
  posted: [] as string[],
  postError: null as Error | null,
  saved: [] as NotifierState[],
}

const inRange = (block: bigint, q: { fromBlock: bigint; toBlock: bigint }) => block >= q.fromBlock && block <= q.toBlock

const client = {
  getBlock: async () => ({ number: world.head, timestamp: world.now }),
  getLogs: async (q: { address: Address; args: Record<string, unknown>; fromBlock: bigint; toBlock: bigint }) => {
    if (isAddressEqual(q.address, config.enforcer)) {
      world.logQueries.push({ fromBlock: q.fromBlock, toBlock: q.toBlock })
      expect(q.args.delegationManager).toBe(FRAMEWORK.delegationManager)
      return world.used
        .filter((u) => inRange(u.block, q))
        .map((u) => ({ transactionHash: u.tx, args: { questId: u.questId, wallet: u.wallet, redeemer: u.redeemer } }))
    }
    const receivers = q.args.receiver as Address[] // the owners' filter
    return world.deposits
      .filter((d) => inRange(d.block, q) && receivers.includes(d.receiver))
      .map((d) => ({ transactionHash: d.tx, args: { receiver: d.receiver, termId: d.termId, assets: d.assets } }))
  },
} as unknown as PublicClient // only `getBlock` and `getLogs` are reached

const gql: NotifierDeps['gql'] = async (query, variables) => {
  if (query.includes('NotifierQuests')) {
    const held = (label: string, seconds: number) => ({ predicate: { label }, object: { data: String(seconds) }, positions: [{ account_id: ADMIN }] })
    return {
      triples: [{ subject: { term_id: QUEST, label: 'Quest 2', as_subject_triples: [held('starts_on', START), held('ends_on', START + 7 * DAY - 1)] } }],
    }
  }
  if (query.includes('QuestEntries')) return { triples: [{ term_id: T1, counter_term_id: K1, subject: { term_id: hex(40), label: 'Feedback board' } }] }
  if (query.includes('NotifierNames')) return { accounts: [{ id: DELEGATE.address, label: 'saulo.box' }, { id: OWNER.address, label: '0x59c6...690d' }] }
  if (query.includes('NotifierPublications')) {
    const after = variables.after as string
    return {
      triples: net.rows
        .filter((r) => r.createdAt > after)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((r) => ({
          term_id: r.tripleId,
          created_at: r.createdAt,
          creator_id: r.creator,
          subject: { value: { thing: { description: r.description } } },
          object: { data: r.account },
        })),
    }
  }
  throw new Error(`unexpected query ${query.slice(0, 40)}`)
}

const deps = (): NotifierDeps => ({
  client,
  gql,
  config,
  predicateId: PREDICATE,
  publisher: null,
  admins: [ADMIN],
  labels: { bestOf: 'best of', collection: 'Intuition.box Quest', startsOn: 'starts_on', endsOn: 'ends_on' },
  post: async (content) => {
    if (world.postError) throw world.postError
    world.posted.push(content)
  },
  message: { appUrl: null, symbol: 'tTRUST' },
})
const save = async (state: NotifierState) => {
  world.saved.push(state)
}
/** A state as the first pass leaves it: at block 1000, before any publication of the test. */
const started = (): NotifierState => ({ ...EMPTY_STATE, lastBlock: '1000', lastPublishedAt: '2020-01-01T00:00:00.000Z' })

beforeEach(() => {
  resetNet(undefined)
  Object.assign(world, { head: 1000n, now: BigInt(START), used: [], deposits: [], logQueries: [], posted: [], postError: null, saved: [] })
})

describe('runPass', () => {
  it('posts nothing about the past on its first pass: it starts at the latest block and the present time', async () => {
    await publishDelegation(config, OWNER, DELEGATE.address)
    world.used.push({ block: 900n, tx: TX, questId: QUEST, wallet: OWNER.address, redeemer: DELEGATE.address })
    const state = await runPass(deps(), EMPTY_STATE, save)
    expect(world.posted).toEqual([])
    expect(state).toMatchObject({ lastBlock: '1000', lastPublishedAt: new Date(START * 1000).toISOString() })
    expect(world.saved).toEqual([state])
  })

  it('tells of a cast with its split, once, and moves past the blocks it read', async () => {
    world.head = 1010n
    world.used.push({ block: 1005n, tx: TX, questId: QUEST, wallet: OWNER.address, redeemer: DELEGATE.address })
    world.deposits.push({ block: 1005n, tx: TX, receiver: OWNER.address, termId: T1, assets: 3n * 10n ** 17n })
    world.deposits.push({ block: 1005n, tx: TX, receiver: OWNER.address, termId: K1, assets: 10n ** 17n })
    const state = await runPass(deps(), started(), save)
    expect(world.posted).toHaveLength(1)
    expect(world.posted[0]).toContain(`**saulo.box** (\`${DELEGATE.address.slice(0, 6)}…${DELEGATE.address.slice(-4)}\`) voted for \`${OWNER.address}\` on **Quest 2** with 0.4 tTRUST`)
    expect(world.posted[0]).toContain('• FOR Feedback board: 75 %\n• AGAINST Feedback board: 25 %')
    expect(world.logQueries).toEqual([{ fromBlock: 1001n, toBlock: 1010n }])
    expect(state.lastBlock).toBe('1010')
    expect(state.castOwners[QUEST]).toEqual([OWNER.address])

    world.head = 1020n
    const again = await runPass(deps(), state, save)
    expect(world.posted).toHaveLength(1)
    expect(world.logQueries[1]).toEqual({ fromBlock: 1011n, toBlock: 1020n })
    expect(again.lastBlock).toBe('1020')
  })

  it('tells of a new delegation and of a relay, and not of a publication someone else made', async () => {
    const given = await publishDelegation(config, OWNER, DELEGATE.address, { cap: 2n * 10n ** 18n })
    await publishRelay(config, DELEGATE, given, OTHER.address, { domainId: QUEST })
    // a third party publishes a copy of the delegation
    net.rows.push({ ...net.rows[0], tripleId: hex(77), creator: OTHER.address, createdAt: '2099-01-01T00:00:00.000Z' })
    const state = await runPass(deps(), started(), save)
    expect(world.posted).toHaveLength(2)
    expect(world.posted[0]).toContain(`\`${OWNER.address}\` delegated their voice to **saulo.box**`)
    expect(world.posted[0]).toContain('every quest, up to 2 tTRUST per quest.')
    expect(world.posted[1]).toContain(`passed \`${OWNER.address}\`’s voice on to \`${OTHER.address}\`: the quest **Quest 2**`)
    expect(state.lastPublishedAt).toBe('2099-01-01T00:00:00.000Z')
    await runPass(deps(), state, save)
    expect(world.posted).toHaveLength(2)
  })

  it('announces the delegate window, then the last day with the owners delegates voted for', async () => {
    world.now = BigInt(START + 3 * DAY + 30)
    let state = await runPass(deps(), started(), save)
    expect(world.posted).toEqual([expect.stringContaining('Delegates can now vote on **Quest 2**')])

    world.head = 1010n
    world.used.push({ block: 1005n, tx: TX, questId: QUEST, wallet: OWNER.address, redeemer: DELEGATE.address })
    world.deposits.push({ block: 1005n, tx: TX, receiver: OWNER.address, termId: T1, assets: 10n ** 17n })
    world.now = BigInt(START + 6 * DAY + 60)
    state = await runPass(deps(), state, save)
    expect(world.posted).toHaveLength(3)
    expect(world.posted[2]).toContain('Last day on **Quest 2**')
    expect(world.posted[2]).toContain(`Delegates voted for one person: \`${OWNER.address}\``)

    state = await runPass(deps(), state, save)
    expect(world.posted).toHaveLength(3)
    // the quest ended: its owner list is dropped
    world.now = BigInt(START + 8 * DAY)
    expect((await runPass(deps(), state, save)).castOwners).toEqual({})
  })

  it('stops when Discord refuses, keeps what it posted, and resumes without posting twice', async () => {
    world.head = 1010n
    for (const [i, wallet] of [OWNER.address, OTHER.address].entries()) {
      world.used.push({ block: 1005n, tx: hex(50 + i), questId: QUEST, wallet, redeemer: DELEGATE.address })
      world.deposits.push({ block: 1005n, tx: hex(50 + i), receiver: wallet, termId: T1, assets: 10n ** 17n })
    }
    let calls = 0
    const flaky = { ...deps(), post: async (content: string) => {
      if (++calls === 2) throw new Error('Discord refused the message (HTTP 500)')
      world.posted.push(content)
    } }
    await expect(runPass(flaky, started(), save)).rejects.toThrow('Discord refused')
    const kept = world.saved[world.saved.length - 1]
    expect(kept.lastBlock).toBe('1000')
    expect(kept.sent).toHaveLength(1)

    const state = await runPass(deps(), kept, save)
    expect(world.posted).toHaveLength(2)
    expect(new Set(world.posted).size).toBe(2)
    expect(state.lastBlock).toBe('1010')
  })

  it('catches up a long stop over several passes', async () => {
    world.head = 51_000n
    const state = await runPass(deps(), started(), save)
    expect(world.logQueries).toEqual([{ fromBlock: 1001n, toBlock: 21_000n }])
    expect(state.lastBlock).toBe('21000')
  })
})
