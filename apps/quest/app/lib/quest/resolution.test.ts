import { getAddress, type Address, type Hex } from 'viem'
import { describe, expect, it } from 'vitest'

import { computeStandings, type StandingsTriple } from './standings-formula'
import {
  buildResolution,
  firstBlockAtOrAfter,
  matchDelegatedCasts,
  resolutionSchema,
  type DelegatedCast,
  type SnapshotInput,
} from './resolution'

const E18 = 10n ** 18n
// checksummed, as the output writes addresses
const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const id = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex

describe('firstBlockAtOrAfter', () => {
  // block n has timestamp 1000 + 2n
  const chain = { latest: 100n, timestampOf: async (n: bigint) => 1000 + 2 * Number(n) }

  it('finds the first block whose timestamp reaches the target', async () => {
    expect(await firstBlockAtOrAfter(1050, chain)).toBe(25n)
    expect(await firstBlockAtOrAfter(1051, chain)).toBe(26n)
  })

  it('answers the first block when the target is older than the range', async () => {
    expect(await firstBlockAtOrAfter(5, { ...chain, from: 10n })).toBe(10n)
  })

  it('answers null while the target is after the latest block', async () => {
    expect(await firstBlockAtOrAfter(1201, chain)).toBeNull()
    expect(await firstBlockAtOrAfter(1200, chain)).toBe(100n)
  })
})

describe('matchDelegatedCasts', () => {
  const DM = addr(0xd0)
  const member = addr(1)
  const va = addr(0x101)
  const delegate = addr(0xde)
  const t1 = id(0xa1)
  const tx = id(0x77)
  const base = {
    delegationManager: DM,
    members: [{ address: member, votingAccount: va }],
    questTermIds: [t1],
    redeemed: [{ txHash: tx, rootDelegator: va, redeemer: delegate }],
    used: [{ txHash: tx, delegationManager: DM, wallet: member }],
    deposits: [{ txHash: tx, blockNumber: 50n, sender: va, receiver: member, termId: t1, shares: 3n, assets: 4n }],
  }

  it('attributes a deposit of the voting account for the member to the redeemer', () => {
    expect(matchDelegatedCasts(base)).toEqual([
      { member, delegate, txHash: tx, blockNumber: 50n, termId: t1, shares: 3n, assets: 4n },
    ])
  })

  it('ignores a DelegationUsed emitted under another DelegationManager (a forged event)', () => {
    expect(matchDelegatedCasts({ ...base, used: [{ txHash: tx, delegationManager: addr(0xbad), wallet: member }] })).toEqual([])
  })

  it('ignores a transaction without a redemption rooted in the voting account', () => {
    expect(matchDelegatedCasts({ ...base, redeemed: [{ txHash: tx, rootDelegator: addr(0x999), redeemer: delegate }] })).toEqual([])
  })

  it('ignores deposits on other terms and deposits paid by someone else', () => {
    expect(matchDelegatedCasts({ ...base, questTermIds: [id(0xff)] })).toEqual([])
    expect(matchDelegatedCasts({ ...base, deposits: [{ ...base.deposits[0], sender: addr(5) }] })).toEqual([])
    expect(matchDelegatedCasts({ ...base, deposits: [{ ...base.deposits[0], receiver: addr(5) }] })).toEqual([])
  })

  it('compares addresses and ids whatever their case', () => {
    const upper = (a: string) => a.toUpperCase().replace('0X', '0x') as Address
    expect(
      matchDelegatedCasts({
        ...base,
        redeemed: [{ txHash: tx, rootDelegator: upper(va), redeemer: delegate }],
        deposits: [{ ...base.deposits[0], sender: upper(va) }],
      }),
    ).toHaveLength(1)
  })
})

describe('buildResolution', () => {
  const A = addr(0xa1)
  const B = addr(0xb2)
  const STRANGER = addr(0x5e)
  const entries = [1, 2, 3].map((n) => ({
    tripleId: id(0x10 + n),
    counterId: id(0x20 + n),
    entryId: id(0x30 + n),
    label: `Entry ${n}`,
  }))
  const input: SnapshotInput = {
    chainId: 13579,
    multivault: addr(0xaa),
    curveId: 1n,
    quest: { id: id(0x99), label: 'A quest' },
    snapshot: { block: 500n, timestamp: 1_800_000_002, questEnd: 1_800_000_000, provisional: false },
    members: [
      { address: A, votingAccount: addr(0x1a) },
      { address: B, votingAccount: addr(0x1b) },
    ],
    entries,
    prices: Object.fromEntries(entries.flatMap((e) => [[e.tripleId, E18], [e.counterId, E18]])),
    shares: [
      { account: A, termId: entries[0].tripleId, shares: 10n * E18 },
      { account: A, termId: entries[1].tripleId, shares: 10n * E18 },
      { account: A, termId: entries[2].counterId, shares: 20n * E18 },
      { account: B, termId: entries[0].tripleId, shares: 5n * E18 },
      // not a member: counts for nothing
      { account: STRANGER, termId: entries[1].tripleId, shares: 1000n * E18 },
      // a member's empty position is no position
      { account: B, termId: entries[1].tripleId, shares: 0n },
    ],
    casts: [],
  }

  it('computes the standings with the app formula, members only', () => {
    const out = buildResolution(input)
    const rows: StandingsTriple[] = [
      { term_id: entries[0].tripleId, subject: { term_id: entries[0].entryId, label: 'Entry 1' }, term: price(), counter_term: price(), positions: [pos(A, 10n), pos(B, 5n)], counter_positions: [] },
      { term_id: entries[1].tripleId, subject: { term_id: entries[1].entryId, label: 'Entry 2' }, term: price(), counter_term: price(), positions: [pos(A, 10n)], counter_positions: [] },
      { term_id: entries[2].tripleId, subject: { term_id: entries[2].entryId, label: 'Entry 3' }, term: price(), counter_term: price(), positions: [], counter_positions: [pos(A, 20n)] },
    ]
    const app = computeStandings(rows)
    expect(out.standings.map((s) => [s.tripleId, s.rank, s.score, s.net, s.split, s.voters])).toEqual(
      app.standings.map((s) => [s.tripleId, s.rank, s.score, s.net, s.split, s.voters]),
    )
    expect(out.standings[0].memberFor).toBe(String(15n * E18))
    expect(out.memberVoters).toBe(2)
  })

  it('lists the top 3 and the AGAINST position of a member', () => {
    const out = buildResolution(input)
    expect(out.top3.map((t) => t.entryId)).toEqual([entries[0].entryId, entries[1].entryId])
    const a = out.members.find((m) => m.address === A)!
    expect(a.positions.map((p) => [p.entryId, p.side, p.shares])).toEqual([
      [entries[0].entryId, 'FOR', String(10n * E18)],
      [entries[1].entryId, 'FOR', String(10n * E18)],
      [entries[2].entryId, 'AGAINST', String(20n * E18)],
    ])
    expect(out.members.map((m) => m.address)).toEqual([A, B])
  })

  it('shows the part of a position a delegate cast, capped at what is still held', () => {
    const cast = (shares: bigint, delegate: Address, tx: number): DelegatedCast => ({
      member: A, delegate, txHash: id(tx), blockNumber: BigInt(tx), termId: entries[0].tripleId, shares, assets: shares,
    })
    const out = buildResolution({ ...input, casts: [cast(4n * E18, addr(0xd1), 7), cast(3n * E18, addr(0xd2), 8)] })
    const p = out.members.find((m) => m.address === A)!.positions[0]
    expect(p.delegated?.shares).toBe(String(7n * E18))
    expect(p.delegated?.amount).toBe(String(7n * E18))
    expect(p.delegated?.casts.map((c) => c.delegate)).toEqual([addr(0xd1), addr(0xd2)])
    // the owner kept 3: the delegated part cannot exceed what is held now
    const less = buildResolution({ ...input, casts: [cast(40n * E18, addr(0xd1), 7)] })
    expect(less.members.find((m) => m.address === A)!.positions[0].delegated?.shares).toBe(String(10n * E18))
    // a position nobody cast on has no delegated part
    expect(out.members.find((m) => m.address === B)!.positions[0].delegated).toBeNull()
  })

  it('writes JSON the schema accepts, bigints as decimal strings', () => {
    const out = buildResolution(input)
    const json = JSON.parse(JSON.stringify(out))
    expect(resolutionSchema.parse(json)).toEqual(json)
    expect(json.snapshot).toEqual({
      block: '500',
      timestamp: 1_800_000_002,
      time: '2027-01-15T08:00:02.000Z',
      questEnd: 1_800_000_000,
      provisional: false,
    })
  })
})

const price = () => ({ vaults: [{ current_share_price: String(E18) }] })
const pos = (account: Address, tokens: bigint) => ({ account_id: account, shares: String(tokens * E18) })
