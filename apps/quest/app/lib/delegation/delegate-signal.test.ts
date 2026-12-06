import type { Address } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { delegateSignals, lastEndedQuests, readDelegateSignals, type SignalTriple } from './delegate-signal'

const ONE = (10n ** 18n).toString()
const price = { vaults: [{ current_share_price: ONE }] }
const wei = (n: number) => (BigInt(n) * 10n ** 18n).toString()

const M1: Address = '0x1111111111111111111111111111111111111111' // a member, also a delegate
const M2: Address = '0x2222222222222222222222222222222222222222' // a member
const D2: Address = '0x3333333333333333333333333333333333333333' // a delegate who is not a member

type Stake = Record<string, number>
/** A "best of" triple of quest `quest` for entry `entry`: FOR and AGAINST stakes by account, at a price of 1. */
const triple = (quest: string, entry: string, forStakes: Stake = {}, againstStakes: Stake = {}): SignalTriple => ({
  term_id: `triple-${quest}-${entry}`,
  object_id: quest,
  subject: { term_id: entry, label: `Entry ${entry}` },
  term: price,
  counter_term: price,
  positions: Object.entries(forStakes).map(([account_id, n]) => ({ account_id, shares: wei(n) })),
  counter_positions: Object.entries(againstStakes).map(([account_id, n]) => ({ account_id, shares: wei(n) })),
})

const quests = [
  { id: 'q1', title: 'Quest 1' },
  { id: 'q2', title: 'Quest 2' },
  { id: 'q3', title: 'Quest 3' },
]

const triples: SignalTriple[] = [
  // q1: M1 splits 6/2 over A and B, M2 puts everything on C: scores C 1, A 0.75, B 0.25, D 0 (top 3 = C, A, B)
  triple('q1', 'A', { [M1]: 6 }),
  triple('q1', 'B', { [M1]: 2 }),
  triple('q1', 'C', { [M2]: 4 }),
  triple('q1', 'D', { [D2]: 5 }), // a non-member's stake never ranks an entry
  // q2: nobody we look at voted
  triple('q2', 'E', { [M2]: 1 }),
  // q3: M1 backs X with 1 and is against Y with 3
  triple('q3', 'X', { [M1]: 1 }),
  triple('q3', 'Y', {}, { [M1]: 3 }),
]

describe('delegateSignals: the signal on a delegate (ADR 0021)', () => {
  const [s1, s2] = delegateSignals({ quests, delegates: [M1, D2], members: [M1, M2], triples })

  it('shows, per quest, the entry with the delegate largest stake and its percent of the delegate stake on that quest', () => {
    expect(s1.votes[0]).toMatchObject({ questId: 'q1', choice: { entryId: 'A', label: 'Entry A' }, percent: 75 })
    // AGAINST stakes count in the total: 1 of 4 on q3
    expect(s1.votes[2]).toMatchObject({ questId: 'q3', choice: { entryId: 'X' }, percent: 25 })
  })

  it('keeps a quest the delegate did not vote on, with no choice', () => {
    expect(s1.votes[1]).toMatchObject({ questId: 'q2', choice: null, percent: null, top3: false })
  })

  it('marks a choice that ended in the top 3 of the member standings, and counts the quests voted', () => {
    expect(s1.votes.map((v) => v.top3)).toEqual([true, false, true])
    expect(s1).toMatchObject({ voted: 2, top3: 2 })
  })

  it('reads a non-member delegate the same way, its stake not counting in the standings', () => {
    expect(s2.votes[0]).toMatchObject({ choice: { entryId: 'D' }, percent: 100, top3: false })
    expect(s2).toMatchObject({ voted: 1, top3: 0 })
  })

  it('has no vote for a delegate whose only stake on a quest is AGAINST', () => {
    const only = [triple('q3', 'Y', {}, { [D2]: 3 })]
    const [s] = delegateSignals({ quests: [quests[2]], delegates: [D2], members: [], triples: only })
    expect(s.votes[0]).toMatchObject({ choice: null, percent: null })
  })

  it('matches accounts whatever their case', () => {
    const [s] = delegateSignals({ quests: [quests[0]], delegates: [M1.toUpperCase().replace('0X', '0x') as Address /* test input: the same address in upper case */], members: [M1, M2], triples })
    expect(s.votes[0].choice?.entryId).toBe('A')
  })
})

describe('lastEndedQuests', () => {
  const q = (id: string, status: string, endDate: string) => ({ id, title: id, status, endDate })
  it('keeps the 5 newest ended quests', () => {
    const all = [
      q('a', 'past', '2026-01-10'),
      q('b', 'ongoing', '2026-12-30'),
      q('c', 'past', '2026-03-01'),
      q('d', 'past', '2026-02-01'),
      q('e', 'past', '2026-04-01'),
      q('f', 'past', '2026-05-01'),
      q('g', 'past', '2026-06-01'),
      q('h', 'upcoming', ''),
    ]
    expect(lastEndedQuests(all).map((x) => x.id)).toEqual(['g', 'f', 'e', 'c', 'd'])
  })
})

describe('readDelegateSignals: one indexer query for every delegate', () => {
  it('asks once, for the quests and the delegates and members together', async () => {
    const gql = vi.fn(async () => ({ triples }))
    const out = await readDelegateSignals(gql, { quests, delegates: [M1, D2], members: [M2], curveId: '1' })
    expect(gql).toHaveBeenCalledTimes(1)
    const vars = (gql.mock.calls[0] as unknown[])[1] as { questIds: string[]; accounts: string[]; curveId: string }
    expect(vars.questIds).toEqual(['q1', 'q2', 'q3'])
    expect(vars.accounts.map((a) => a.toLowerCase()).sort()).toEqual([M1, M2, D2].sort())
    expect(out.map((s) => s.delegate.toLowerCase())).toEqual([M1, D2])
  })

  it('asks nothing without a delegate or an ended quest', async () => {
    const gql = vi.fn()
    expect(await readDelegateSignals(gql, { quests, delegates: [], members: [], curveId: '1' })).toEqual([])
    expect(await readDelegateSignals(gql, { quests: [], delegates: [M1], members: [], curveId: '1' })).toEqual([])
    expect(gql).not.toHaveBeenCalled()
  })

  it('refuses a malformed answer', async () => {
    await expect(readDelegateSignals(async () => ({ triples: [{}] }), { quests, delegates: [M1], members: [], curveId: '1' })).rejects.toThrow()
  })
})
