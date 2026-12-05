// @vitest-environment node
import { decodeFunctionData, getAddress, type Address, type Hex, type PublicClient } from 'viem'
import { describe, expect, it } from 'vitest'

import { FRAMEWORK } from './framework'
import { questScopeAbi } from './quest-scope-abi'
import {
  buildSetScheduleCall,
  checkNewSchedule,
  readCastFlags,
  readDelegationDelay,
  readQuestSchedule,
  readQuestTermIds,
  readScheduleAdmin,
  scheduleBounds,
  sessionWindow,
  voiceCastability,
  type QuestSchedule,
} from './quest-schedule'

// Placeholders: QuestScope is not deployed anywhere yet; never real ids.
const QUEST_SCOPE: Address = '0x5555555555555555555555555555555555555555'
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const A = getAddress('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
const B = getAddress('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
const DAY = 86_400n
const DELAY = 5n * DAY
/** 2026-12-07 00:00:00 UTC */
const START = 1_796_601_600n
const END = START + 7n * DAY - 1n
const BEST_OF: Hex = `0x${'B0'.repeat(32)}`
const COLLECTION: Hex = `0x${'C0'.repeat(32)}`

type Read = { address: Address; functionName: string; args?: readonly unknown[] }

/** `QuestScope` at the network boundary: its view functions, from a fixed state. */
const questScope = (state: {
  schedules?: Record<Hex, [bigint, bigint]>
  cast?: Address[]
  owner?: Address
  delay?: bigint
}) => {
  const reads: Read[] = []
  const client = {
    readContract: async (read: Read) => {
      reads.push(read)
      expect(read.address).toBe(QUEST_SCOPE)
      switch (read.functionName) {
        case 'DELEGATION_DELAY':
          return state.delay ?? DELAY
        case 'schedule':
          return state.schedules?.[read.args?.[0] as Hex] ?? [0n, 0n] // the quest id argument
        case 'castFlag': {
          const [manager, quest, wallet] = read.args as [Address, Hex, Address] // the flag's key
          expect(manager).toBe(FRAMEWORK.delegationManager)
          expect(quest).toBe(QUEST)
          return (state.cast ?? []).includes(wallet)
        }
        case 'owner':
          return state.owner ?? A
        case 'BEST_OF_ID':
          return BEST_OF
        case 'COLLECTION_ID':
          return COLLECTION
        default:
          throw new Error(`unexpected read ${read.functionName}`)
      }
    },
  } as unknown as Pick<PublicClient, 'readContract'> // only readContract is reached
  return { client, reads }
}

const scheduled: QuestSchedule = { kind: 'scheduled', start: START, end: END, delegationOpensAt: START + DELAY }

describe('scheduleBounds: the admin’s dates on chain (ADR 0043)', () => {
  it('starts at 00:00 UTC of starts_on and ends at 23:59:59 UTC of ends_on', () => {
    expect(scheduleBounds('2026-12-07', '2026-12-13')).toEqual({ ok: true, start: START, end: END })
  })

  it('refuses a malformed date or an end before the start, saying which', () => {
    expect(scheduleBounds('2026-12-7', '2026-12-13')).toEqual({ ok: false, reason: 'invalid-date' })
    expect(scheduleBounds('2026-02-30', '2026-03-13')).toEqual({ ok: false, reason: 'invalid-date' })
    expect(scheduleBounds('2026-12-13', '2026-12-07')).toEqual({ ok: false, reason: 'end-before-start' })
  })
})

describe('readQuestTermIds', () => {
  it('reads the best of and collection term ids QuestScope was deployed with, lowercased for the indexer', async () => {
    const { client } = questScope({})
    expect(await readQuestTermIds(client, { questScope: QUEST_SCOPE })).toEqual({
      bestOfId: `0x${'b0'.repeat(32)}`,
      collectionId: `0x${'c0'.repeat(32)}`,
    })
  })
})

describe('readDelegationDelay', () => {
  it('is the contract’s DELEGATION_DELAY, in seconds', async () => {
    const { client } = questScope({ delay: 3n * DAY })
    expect(await readDelegationDelay(client, { questScope: QUEST_SCOPE })).toBe(3n * DAY)
  })
})

describe('readQuestSchedule', () => {
  it('reads the stored window and the contract’s delegation delay', async () => {
    const { client } = questScope({ schedules: { [QUEST]: [START, END] } })
    expect(await readQuestSchedule(client, { questScope: QUEST_SCOPE, questId: QUEST })).toEqual(scheduled)
  })

  it('is unscheduled when the contract holds no schedule for the quest', async () => {
    const { client } = questScope({})
    expect(await readQuestSchedule(client, { questScope: QUEST_SCOPE, questId: QUEST })).toEqual({ kind: 'unscheduled' })
  })
})

describe('sessionWindow: what the chain lets happen now (spec ch. 5.4)', () => {
  it.each([
    ['before-start', START - 1n],
    ['own-voices', START],
    ['own-voices', START + DELAY - 1n],
    ['delegation-window', START + DELAY],
    ['delegation-window', END],
    ['ended', END + 1n],
  ] as const)('is %s at %s', (window, now) => {
    expect(sessionWindow(scheduled, now)).toBe(window)
  })

  it('is unscheduled without a schedule', () => {
    expect(sessionWindow({ kind: 'unscheduled' }, START)).toBe('unscheduled')
  })
})

describe('readCastFlags', () => {
  it('reads each voice’s cast flag under the DelegationManager, per quest (ADR 0042)', async () => {
    const { client } = questScope({ cast: [B] })
    expect(await readCastFlags(client, { questScope: QUEST_SCOPE, questId: QUEST, wallets: [A, B] })).toEqual({
      [A]: false,
      [B]: true,
    })
  })
})

describe('voiceCastability: whether a delegate may still cast a carried voice', () => {
  const open = START + DELAY

  it('is castable inside the delegation window when nothing was deposited on it', () => {
    expect(voiceCastability({ schedule: scheduled, cast: false, now: open })).toEqual({ castable: true })
  })

  it.each([
    ['unscheduled', { schedule: { kind: 'unscheduled' } as const, cast: false, now: open }],
    ['before-window', { schedule: scheduled, cast: false, now: open - 1n }],
    ['ended', { schedule: scheduled, cast: false, now: END + 1n }],
    ['already-cast', { schedule: scheduled, cast: true, now: open }],
  ] as const)('is not castable, %s', (reason, input) => {
    expect(voiceCastability(input)).toEqual({ castable: false, reason })
  })
})

describe('checkNewSchedule: what setSchedule would refuse (ADR 0043, 0049)', () => {
  it('accepts a schedule that leaves a delegation window, on a quest not started yet', () => {
    expect(checkNewSchedule({ start: START, end: END, delay: DELAY, current: { kind: 'unscheduled' }, now: START - DAY })).toEqual({
      ok: true,
    })
    expect(checkNewSchedule({ start: START, end: END, delay: DELAY, current: scheduled, now: START - 1n })).toEqual({ ok: true })
  })

  it('refuses a schedule with no delegation window: end must be after start + delay', () => {
    expect(
      checkNewSchedule({ start: START, end: START + DELAY, delay: DELAY, current: { kind: 'unscheduled' }, now: 0n }),
    ).toEqual({ ok: false, reason: 'no-delegation-window' })
  })

  it('refuses to rewrite a schedule whose quest has started', () => {
    expect(checkNewSchedule({ start: START, end: END, delay: DELAY, current: scheduled, now: START })).toEqual({
      ok: false,
      reason: 'schedule-locked',
    })
  })
})

describe('readScheduleAdmin', () => {
  it('is the contract’s single owner (ADR 0049)', async () => {
    const { client } = questScope({ owner: B })
    expect(await readScheduleAdmin(client, { questScope: QUEST_SCOPE })).toBe(B)
  })
})

describe('buildSetScheduleCall', () => {
  it('calls setSchedule(questId, start, end) on QuestScope, with no value', () => {
    const call = buildSetScheduleCall({ questScope: QUEST_SCOPE, questId: QUEST, start: START, end: END })
    expect(call.to).toBe(QUEST_SCOPE)
    expect(call.value).toBe(0n)
    expect(decodeFunctionData({ abi: questScopeAbi, data: call.data })).toEqual({
      functionName: 'setSchedule',
      args: [QUEST, START, END],
    })
  })
})
