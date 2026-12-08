// @vitest-environment node
import { parseEther, type Address, type Hex } from 'viem'
import { describe, expect, it } from 'vitest'

import {
  capOf,
  castsCovered,
  clampShare,
  isLowBalance,
  planDelegateChanges,
  sharesOfCaps,
  type CurrentDelegation,
} from './delegate-split'

const COLLECTION: Hex = `0x${'c0'.repeat(32)}`
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const ZET: Address = '0x1111111111111111111111111111111111111111'
const SAULO: Address = '0x2222222222222222222222222222222222222222'
const MAX: Address = '0x3333333333333333333333333333333333333333'

const current = (hash: string, delegate: Address, cap: bigint, domainId: Hex = COLLECTION): CurrentDelegation => ({
  hash: `0x${hash.repeat(64)}` as Hex, // test fixture: 64 hex digits
  delegate,
  domainId,
  cap,
})

describe('casts covered and the low-balance alert (spec/plan/voting-account.md "Budget")', () => {
  it('counts the casts the balance covers at the total per quest, rounding down', () => {
    expect(castsCovered(parseEther('25'), parseEther('10'))).toBe(2n)
    expect(castsCovered(parseEther('30'), parseEther('10'))).toBe(3n)
  })

  it('has no count without a total per quest', () => {
    expect(castsCovered(parseEther('5'), 0n)).toBeNull()
  })

  it('alerts under 3 casts, never without delegates', () => {
    expect(isLowBalance(parseEther('29.9'), parseEther('10'))).toBe(true)
    expect(isLowBalance(parseEther('30'), parseEther('10'))).toBe(false)
    expect(isLowBalance(0n, 0n)).toBe(false)
  })
})

describe('shares and caps (spec/plan/profile.md "Decided" 1)', () => {
  it('gives each delegate its cap as a percentage of the total, summing to 100', () => {
    expect(sharesOfCaps([parseEther('6'), parseEther('4')])).toEqual([60, 40])
    const thirds = sharesOfCaps([1n, 1n, 1n])
    expect(thirds.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6)
    expect(thirds[0]).toBe(33.33)
  })

  it('has no shares without caps', () => {
    expect(sharesOfCaps([])).toEqual([])
    expect(sharesOfCaps([0n])).toEqual([0])
  })

  it('caps a delegate at total × share, to the basis point', () => {
    expect(capOf(parseEther('10'), 60)).toBe(parseEther('6'))
    expect(capOf(parseEther('10'), 33.33)).toBe(parseEther('3.333'))
  })

  it('keeps every slider at or above zero and the sum at or below 100', () => {
    expect(clampShare({ a: 40, b: 30 }, 'a', 90)).toBe(70)
    expect(clampShare({ a: 40, b: 30 }, 'a', -20)).toBe(0)
    expect(clampShare({ a: 40, b: 30 }, 'b', 50)).toBe(50)
  })
})

describe('planDelegateChanges: what saving the delegates signs and revokes (spec/plan/profile.md "Decided" 3)', () => {
  const total = parseEther('10')

  it('signs every new delegate at total × share', () => {
    const plan = planDelegateChanges({
      total,
      current: [],
      rows: [
        { delegate: ZET, percent: 70, domainId: COLLECTION },
        { delegate: SAULO, percent: 30, domainId: QUEST },
      ],
    })
    expect(plan).toEqual({
      kind: 'ok',
      revoke: [],
      sign: [
        { delegate: ZET, domainId: COLLECTION, cap: parseEther('7') },
        { delegate: SAULO, domainId: QUEST, cap: parseEther('3') },
      ],
    })
  })

  it('leaves an unchanged delegation alone, rounding included', () => {
    const live = [current('a', ZET, parseEther('1')), current('b', SAULO, parseEther('1')), current('c', MAX, parseEther('1'))]
    const shares = sharesOfCaps(live.map((l) => l.cap))
    const plan = planDelegateChanges({
      total: parseEther('3'),
      current: live,
      rows: live.map((l, i) => ({ delegate: l.delegate, percent: shares[i], domainId: COLLECTION, current: l.hash })),
    })
    expect(plan).toEqual({ kind: 'ok', revoke: [], sign: [] })
  })

  it('edits a share moved by a basis point or two: only the shares shown are left alone (PR #21 review, finding 9)', () => {
    const live = [current('a', ZET, parseEther('1')), current('b', SAULO, parseEther('1')), current('c', MAX, parseEther('1'))]
    // shown 33.33 / 33.33 / 33.34; the owner moves 0.02 % from SAULO to ZET
    const plan = planDelegateChanges({
      total: parseEther('3'),
      current: live,
      rows: [
        { delegate: ZET, percent: 33.35, domainId: COLLECTION, current: live[0].hash },
        { delegate: SAULO, percent: 33.31, domainId: COLLECTION, current: live[1].hash },
        { delegate: MAX, percent: 33.34, domainId: COLLECTION, current: live[2].hash },
      ],
    })
    expect(plan).toEqual({
      kind: 'ok',
      revoke: [live[0], live[1]],
      sign: [
        { delegate: ZET, domainId: COLLECTION, cap: capOf(parseEther('3'), 33.35) },
        { delegate: SAULO, domainId: COLLECTION, cap: capOf(parseEther('3'), 33.31) },
      ],
    })
  })

  it('leaves alone a delegation whose cap the edited row gives exactly, whatever the total shown', () => {
    const zet = current('a', ZET, parseEther('5'))
    const saulo = current('b', SAULO, parseEther('5'))
    const plan = planDelegateChanges({
      total: parseEther('20'),
      current: [zet, saulo],
      rows: [
        { delegate: ZET, percent: 25, domainId: COLLECTION, current: zet.hash },
        { delegate: SAULO, percent: 75, domainId: COLLECTION, current: saulo.hash },
      ],
    })
    expect(plan).toEqual({ kind: 'ok', revoke: [saulo], sign: [{ delegate: SAULO, domainId: COLLECTION, cap: parseEther('15') }] })
  })

  it('edits a changed cap or domain by revoking the old delegation and signing a new one', () => {
    const zet = current('a', ZET, parseEther('5'))
    const saulo = current('b', SAULO, parseEther('5'))
    const plan = planDelegateChanges({
      total,
      current: [zet, saulo],
      rows: [
        { delegate: ZET, percent: 80, domainId: COLLECTION, current: zet.hash },
        { delegate: SAULO, percent: 20, domainId: QUEST, current: saulo.hash },
      ],
    })
    expect(plan).toEqual({
      kind: 'ok',
      revoke: [zet, saulo],
      sign: [
        { delegate: ZET, domainId: COLLECTION, cap: parseEther('8') },
        { delegate: SAULO, domainId: QUEST, cap: parseEther('2') },
      ],
    })
  })

  it('revokes a delegate removed from the list', () => {
    const zet = current('a', ZET, parseEther('5'))
    const saulo = current('b', SAULO, parseEther('5'))
    const plan = planDelegateChanges({
      total: parseEther('5'),
      current: [zet, saulo],
      rows: [{ delegate: ZET, percent: 100, domainId: COLLECTION, current: zet.hash }],
    })
    expect(plan).toEqual({ kind: 'ok', revoke: [saulo], sign: [] })
  })

  it('refuses shares that do not add up to 100 %', () => {
    const plan = planDelegateChanges({
      total,
      current: [],
      rows: [
        { delegate: ZET, percent: 50, domainId: COLLECTION },
        { delegate: SAULO, percent: 30, domainId: COLLECTION },
      ],
    })
    expect(plan).toEqual({ kind: 'invalid', reason: 'The shares add up to 80 %: make them 100 %.' })
  })

  it('refuses a delegate at 0 %, a zero total and the same delegate twice on one domain', () => {
    expect(
      planDelegateChanges({
        total,
        current: [],
        rows: [
          { delegate: ZET, percent: 100, domainId: COLLECTION },
          { delegate: SAULO, percent: 0, domainId: COLLECTION },
        ],
      }),
    ).toEqual({ kind: 'invalid', reason: `Give ${SAULO} a share above 0 %, or remove it.` })
    expect(
      planDelegateChanges({ total: 0n, current: [], rows: [{ delegate: ZET, percent: 100, domainId: COLLECTION }] }),
    ).toEqual({ kind: 'invalid', reason: 'Set a total per quest above 0.' })
    expect(
      planDelegateChanges({
        total,
        current: [],
        rows: [
          { delegate: MAX, percent: 50, domainId: COLLECTION },
          { delegate: MAX, percent: 50, domainId: COLLECTION },
        ],
      }),
    ).toEqual({ kind: 'invalid', reason: `${MAX} is listed twice for the same quests.` })
  })

  it('refuses a share that rounds the cap to nothing', () => {
    expect(
      planDelegateChanges({
        total: 10n,
        current: [],
        rows: [
          { delegate: ZET, percent: 99.99, domainId: COLLECTION },
          { delegate: SAULO, percent: 0.01, domainId: COLLECTION },
        ],
      }),
    ).toEqual({ kind: 'invalid', reason: `The cap of ${SAULO} rounds to 0: raise the total or its share.` })
  })

  it('revokes everything when the list is emptied', () => {
    const zet = current('a', ZET, parseEther('5'))
    expect(planDelegateChanges({ total: 0n, current: [zet], rows: [] })).toEqual({ kind: 'ok', revoke: [zet], sign: [] })
  })
})
