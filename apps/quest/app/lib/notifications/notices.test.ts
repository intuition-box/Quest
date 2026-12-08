import { getAddress, type Address, type Hex } from 'viem'
import { describe, expect, it } from 'vitest'

import { amount, formatNotice, MAX_LENGTH, plain, utc } from './messages'
import { castLines, castsFromLogs, dueTimed, LATE_BY, type CastNotice, type ScheduledQuest } from './notices'

const addr = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const hex = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`
const [MAX, SAULO, ZET, ANA] = [1, 2, 3, 4].map(addr)
const [QUEST, TX, T1, K1, T2, K2] = [10, 20, 31, 32, 33, 34].map(hex)
const DAY = 86_400n

describe('castsFromLogs', () => {
  it('makes one cast per transaction, quest and owner, with the deposits credited to that owner', () => {
    const used = [
      // a relay chain: one use per link, same owner and redeemer
      { txHash: TX, questId: QUEST, wallet: MAX, redeemer: ZET },
      { txHash: TX, questId: QUEST, wallet: MAX, redeemer: ZET },
      { txHash: TX, questId: QUEST, wallet: ANA, redeemer: ZET },
    ]
    const deposits = [
      { txHash: TX, receiver: MAX, termId: T1, assets: 3n },
      { txHash: TX, receiver: MAX, termId: K2, assets: 1n },
      { txHash: TX, receiver: ANA, termId: T1, assets: 5n },
      { txHash: hex(21), receiver: MAX, termId: T2, assets: 9n }, // another transaction: Max's own vote
    ]
    expect(castsFromLogs(used, deposits)).toEqual([
      { txHash: TX, questId: QUEST, owner: MAX, delegate: ZET, deposits: [{ termId: T1, assets: 3n }, { termId: K2, assets: 1n }] },
      { txHash: TX, questId: QUEST, owner: ANA, delegate: ZET, deposits: [{ termId: T1, assets: 5n }] },
    ])
  })

  it('leaves out a use with no deposit', () => {
    expect(castsFromLogs([{ txHash: TX, questId: QUEST, wallet: MAX, redeemer: ZET }], [])).toEqual([])
  })
})

describe('castLines', () => {
  const entries = [
    { tripleId: T1, counterId: K1, label: 'Feedback board' },
    { tripleId: T2, counterId: K2, label: null },
  ]

  it('names each deposit by entry and side, largest first, with percentages that add up to 100', () => {
    const { lines, total } = castLines(
      [
        { termId: K2, assets: 1n },
        { termId: T1, assets: 1n },
        { termId: T1, assets: 1n },
        { termId: hex(99), assets: 1n },
      ],
      entries,
    )
    expect(total).toBe(4n)
    expect(lines.map((l) => [l.label, l.side, l.percent])).toEqual([
      ['Feedback board', 'for', 50],
      ['an unnamed entry', 'against', 25],
      ['another claim', 'for', 25],
    ])
    const thirds = castLines([T1, K1, T2].map((termId) => ({ termId, assets: 1n })), entries).lines.map((l) => l.percent)
    expect(thirds.reduce((sum, p) => sum + p, 0)).toBeCloseTo(100)
  })
})

describe('dueTimed', () => {
  const start = 1_800_000_000n
  const quest: ScheduledQuest = { id: QUEST, title: 'Quest 2', start, end: start + 7n * DAY - 1n }
  const opens = start + 3n * DAY
  const closes = quest.end - DAY
  const kinds = (now: bigint, announced: string[] = []) => dueTimed([quest], now, new Set(announced)).map((t) => t.kind)

  it('announces the delegate window when it opens and the last day when it closes, each once', () => {
    expect(kinds(opens - 1n)).toEqual([])
    expect(kinds(opens)).toEqual(['delegates-open'])
    expect(kinds(closes)).toEqual([])
    expect(kinds(closes + 1n)).toEqual(['last-day'])
    const [open] = dueTimed([quest], opens, new Set())
    expect(kinds(opens + 60n, [open.key])).toEqual([])
  })

  it('skips an event that is too old to be news, and a quest too short for a delegate window', () => {
    expect(kinds(opens + LATE_BY)).toEqual(['delegates-open'])
    expect(kinds(opens + LATE_BY + 1n)).toEqual([])
    expect(dueTimed([{ ...quest, end: start + 4n * DAY }], start + 3n * DAY, new Set())).toEqual([])
  })

  it('announces again when the schedule moves', () => {
    const [open] = dueTimed([quest], opens, new Set())
    const moved = { ...quest, start: start + DAY, end: quest.end + DAY }
    expect(dueTimed([moved], opens + DAY, new Set([open.key])).map((t) => t.kind)).toEqual(['delegates-open'])
  })
})

describe('formatNotice', () => {
  const ctx = { appUrl: 'https://quest.example', symbol: 'tTRUST', nameOf: (a: Address) => (a === SAULO ? 'saulo.box' : null) }
  const cast: CastNotice = {
    kind: 'cast',
    questId: QUEST,
    questTitle: 'Quest 2',
    owner: MAX,
    delegate: SAULO,
    txHash: TX,
    lines: [
      { label: 'Feedback board', side: 'for', assets: 3n * 10n ** 17n, percent: 75 },
      { label: 'Old forum', side: 'against', assets: 10n ** 17n, percent: 25 },
    ],
    total: 4n * 10n ** 17n,
    ownerUntil: 1_800_604_799n,
  }

  it('tells an owner who voted for it, the split, until when it keeps the last word, and where', () => {
    expect(formatNotice(cast, ctx)).toBe(
      `🗳️ **saulo.box** (\`0x0000…0002\`) voted for \`${MAX}\` on **Quest 2** with 0.4 tTRUST:\n` +
        '• FOR Feedback board: 75 %\n' +
        '• AGAINST Old forum: 25 %\n' +
        `\`${MAX}\` keeps the last word: they can change or withdraw it until 22 January 2027, 07:59 UTC.\n` +
        `https://quest.example/app/quest/${QUEST}/vote`,
    )
  })

  it('carries no link without the app’s address, and no deadline without a schedule', () => {
    const text = formatNotice({ ...cast, ownerUntil: null }, { ...ctx, appUrl: null })
    expect(text).not.toContain('http')
    expect(text).not.toContain('last word')
  })

  it('words the timed events and a new voice', () => {
    expect(formatNotice({ kind: 'delegates-open', questId: QUEST, questTitle: 'Quest 2', closesAt: 1_800_518_399n }, { ...ctx, appUrl: null })).toBe(
      '📣 Delegates can now vote on **Quest 2**, until 21 January 2027, 07:59 UTC.\nIf you carry voices, cast them from the quest’s Vote page: each one is cast once.',
    )
    const lastDay = formatNotice({ kind: 'last-day', questId: QUEST, questTitle: 'Quest 2', end: 1_800_604_799n, owners: [MAX, ANA] }, { ...ctx, appUrl: null })
    expect(lastDay).toContain('Delegates voted for 2 people')
    expect(lastDay).toContain('Until 22 January 2027, 07:59 UTC, only you can change where your voice stands.')
    expect(formatNotice({ kind: 'last-day', questId: QUEST, questTitle: 'Quest 2', end: 1n, owners: [] }, ctx)).toContain('No delegate voted for anyone')
    expect(
      formatNotice({ kind: 'new-voice', owner: MAX, from: MAX, delegate: SAULO, relay: false, questTitle: null, capPerQuest: 2n * 10n ** 18n, expiresAt: null }, ctx),
    ).toBe(`🤝 \`${MAX}\` delegated their voice to **saulo.box** (\`0x0000…0002\`): every quest, up to 2 tTRUST per quest.`)
    expect(
      formatNotice({ kind: 'new-voice', owner: MAX, from: SAULO, delegate: ZET, relay: true, questTitle: 'Quest 2', capPerQuest: 10n ** 18n, expiresAt: 1_800_604_799n }, ctx),
    ).toContain(`passed \`${MAX}\`’s voice on to \`${ZET}\`: the quest **Quest 2**, up to 1 tTRUST per quest, until 22 January 2027`)
  })

  it('never lets a name or a title ping, format or link, and stays under Discord’s limit', () => {
    expect(plain('@everyone **bold** [x](https://evil.example)\nnext')).toBe('@​everyone \\*\\*bold\\*\\* \\[x\\]\\(https:​//evil.example\\) next')
    const long = formatNotice({ ...cast, lines: Array.from({ length: 40 }, (_, i) => ({ ...cast.lines[0], label: `Entry ${i} ${'x'.repeat(200)}` })) }, ctx)
    expect(long.length).toBeLessThanOrEqual(MAX_LENGTH)
    expect(long).toContain('• and 28 more')
  })

  it('formats amounts and times', () => {
    expect(amount(1234567890000000000n, 'TRUST')).toBe('1.2345 TRUST')
    expect(amount(10n ** 18n, 'TRUST')).toBe('1 TRUST')
    expect(amount(0n, 'TRUST')).toBe('0 TRUST')
    expect(utc(1_800_000_000n)).toBe('15 January 2027, 08:00 UTC')
  })
})
