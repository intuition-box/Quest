import { describe, expect, it } from 'vitest'

import {
  parseTimestampAtomText,
  timestampAtomText,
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
