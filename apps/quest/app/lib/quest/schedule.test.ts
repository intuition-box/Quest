import { describe, expect, it } from 'vitest'

import {
  parseTimestampAtomText,
  resolveQuestSchedule,
  timestampAtomText,
  type ScheduleTriple,
  utcDayEnd,
  utcDayStart,
} from './schedule'

describe('timestampAtomText (ADR 0002, ADR 0009)', () => {
  it('writes unix seconds as plain decimal text', () => {
    expect(timestampAtomText(1765152000)).toBe('1765152000')
    expect(timestampAtomText(0)).toBe('0')
    expect(timestampAtomText(999_999_999_999)).toBe('999999999999')
  })

  it('refuses what the enforcer could not read: negatives, fractions, more than 12 digits', () => {
    expect(() => timestampAtomText(-1)).toThrow(RangeError)
    expect(() => timestampAtomText(1.5)).toThrow(RangeError)
    expect(() => timestampAtomText(1_000_000_000_000)).toThrow(RangeError)
    expect(() => timestampAtomText(Number.NaN)).toThrow(RangeError)
  })
})

describe('parseTimestampAtomText', () => {
  it('reads 1 to 12 decimal digits', () => {
    expect(parseTimestampAtomText('1765152000')).toBe(1765152000)
    expect(parseTimestampAtomText('0')).toBe(0)
    expect(parseTimestampAtomText('999999999999')).toBe(999_999_999_999)
  })

  it('reads leading zeros as the enforcer does, digit by digit', () => {
    expect(parseTimestampAtomText('01765152000')).toBe(1765152000)
  })

  it('refuses anything else: signs, spaces, decimals, 13 digits, IPFS data, non-strings', () => {
    for (const bad of ['', '+1765152000', '-1', ' 1765152000', '1765152000 ', '1.5', '1e9', '0x10', '1000000000000', 'ipfs://bafkrei', '2026-12-08']) {
      expect(parseTimestampAtomText(bad), bad).toBeNull()
    }
    expect(parseTimestampAtomText(null)).toBeNull()
    expect(parseTimestampAtomText(undefined)).toBeNull()
    expect(parseTimestampAtomText(1765152000)).toBeNull()
  })

  it('round-trips every written value', () => {
    for (const s of [0, 1, 9, 10, 1765152000, 999_999_999_999]) {
      expect(parseTimestampAtomText(timestampAtomText(s))).toBe(s)
    }
  })
})

describe('UTC day instants (ADR 0010)', () => {
  it('starts a day at 00:00:00 UTC', () => {
    expect(utcDayStart('2026-12-08')).toBe(Date.UTC(2026, 11, 8) / 1000)
    expect(utcDayStart('2026-12-08')).toBe(1796688000)
  })

  it('ends a day at 23:59:59 UTC, its last whole second', () => {
    expect(utcDayEnd('2026-12-14')).toBe(Date.UTC(2026, 11, 14, 23, 59, 59) / 1000)
    expect(utcDayEnd('2026-12-14') - utcDayStart('2026-12-14')).toBe(86_399)
  })

  it('handles month, year and leap-day edges', () => {
    expect(utcDayStart('2028-02-29')).toBe(Date.UTC(2028, 1, 29) / 1000)
    expect(utcDayEnd('2026-12-31') + 1).toBe(utcDayStart('2027-01-01'))
  })

  it('refuses a day that is not YYYY-MM-DD or does not exist', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '2026-12-8', '08/12/2026', '', '2026-12-08T00:00:00Z']) {
      expect(() => utcDayStart(bad), bad).toThrow(RangeError)
      expect(() => utcDayEnd(bad), bad).toThrow(RangeError)
    }
  })
})

describe('resolveQuestSchedule', () => {
  const ADMIN = '0xd9ef903b26ab22e7fcf113be92f9444a8a49fb18'
  const OTHER_ADMIN = '0x00000000000000000000000000000000000000bb'
  const STRANGER = '0x00000000000000000000000000000000000000aa'
  const opts = {
    admins: [ADMIN, OTHER_ADMIN],
    durationDays: 7,
    startsOn: 'starts_on',
    endsOn: 'ends_on',
  }
  const START = utcDayStart('2026-12-08')
  const END = utcDayEnd('2026-12-14')

  /** A schedule triple on a timestamp atom; `holders` hold shares on it (checksummed ids, as the indexer). */
  const stamp = (
    predicate: string,
    seconds: number | string,
    holders: Array<[string, string]> = [['0xD9EF903B26Ab22e7FCf113bE92f9444a8A49FB18', '990000000000000']],
    creator = STRANGER,
  ): ScheduleTriple => ({
    creator_id: creator,
    predicate: { label: predicate },
    object: { label: String(seconds), data: String(seconds) },
    positions: holders.map(([account_id, shares]) => ({ account_id, shares })),
  })
  const ipfs = (predicate: string, day: string, creator = ADMIN): ScheduleTriple => ({
    creator_id: creator,
    predicate: { label: predicate },
    object: { label: day, data: 'ipfs://bafkreidate' },
  })

  it('reads a timestamp schedule an admin holds shares on, whoever created it', () => {
    const s = resolveQuestSchedule([stamp('starts_on', START), stamp('ends_on', END)], {
      ...opts,
      now: new Date(START * 1000),
    })
    expect(s.start?.toISOString()).toBe('2026-12-08T00:00:00.000Z')
    expect(s.end?.toISOString()).toBe('2026-12-14T23:59:59.999Z')
    expect(s.status).toBe('ongoing')
  })

  it('is upcoming before 00:00:00 UTC, ongoing through 23:59:59 UTC of the last day, past after', () => {
    const meta = [stamp('starts_on', START), stamp('ends_on', END)]
    const at = (ms: number) => resolveQuestSchedule(meta, { ...opts, now: new Date(ms) }).status
    expect(at(START * 1000 - 1)).toBe('upcoming')
    expect(at(START * 1000)).toBe('ongoing')
    expect(at(END * 1000 + 999)).toBe('ongoing')
    expect(at((END + 1) * 1000)).toBe('past')
  })

  it('ignores timestamp triples no admin holds shares on, even when an admin created them', () => {
    const meta = [
      stamp('starts_on', START, [[STRANGER, '5']], ADMIN),
      stamp('ends_on', END, [['0xD9EF903B26Ab22e7FCf113bE92f9444a8A49FB18', '0']], ADMIN),
    ]
    expect(resolveQuestSchedule(meta, { ...opts, now: new Date() }).status).toBe('proposed')
  })

  it('ignores positions whose share count is not a number', () => {
    const meta = [stamp('starts_on', START, [[ADMIN, 'lots']])]
    expect(resolveQuestSchedule(meta, { ...opts, now: new Date() }).status).toBe('proposed')
  })

  it('without an ends_on timestamp, lasts the default duration', () => {
    const s = resolveQuestSchedule([stamp('starts_on', START)], { ...opts, now: new Date() })
    expect(s.end?.toISOString()).toBe('2026-12-14T23:59:59.999Z')
  })

  it('prefers a held timestamp schedule over IPFS dates', () => {
    const meta = [ipfs('starts_on', '2026-11-30'), ipfs('ends_on', '2026-12-06'), stamp('starts_on', START), stamp('ends_on', END)]
    const s = resolveQuestSchedule(meta, { ...opts, now: new Date() })
    expect(s.start?.toISOString()).toBe('2026-12-08T00:00:00.000Z')
  })

  it('falls back to the IPFS dates once the admin redeemed the timestamp schedule', () => {
    const meta = [
      ipfs('starts_on', '2026-11-30'),
      ipfs('ends_on', '2026-12-06'),
      stamp('starts_on', START, [], ADMIN),
      stamp('ends_on', END, [], ADMIN),
    ]
    const s = resolveQuestSchedule(meta, { ...opts, now: new Date() })
    expect(s.start).toEqual(new Date(2026, 10, 30))
  })

  it('never reads an admin-created timestamp atom as an IPFS day', () => {
    const meta = [stamp('starts_on', '0000000000', [], ADMIN)]
    expect(resolveQuestSchedule(meta, { ...opts, now: new Date() }).status).toBe('proposed')
  })

  it('takes the latest instant when admins hold several schedules', () => {
    const later = utcDayStart('2026-12-15')
    const meta = [
      stamp('starts_on', START),
      stamp('starts_on', later, [['0x00000000000000000000000000000000000000BB', '1']]),
      stamp('ends_on', END),
      stamp('ends_on', utcDayEnd('2026-12-21')),
    ]
    const s = resolveQuestSchedule(meta, { ...opts, now: new Date() })
    expect(s.start?.toISOString()).toBe('2026-12-15T00:00:00.000Z')
    expect(s.end?.toISOString()).toBe('2026-12-21T23:59:59.999Z')
  })
})
