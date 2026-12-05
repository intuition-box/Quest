import { encodeFunctionData, getAddress, type Address, type Hex, type PublicClient } from 'viem'

import { FRAMEWORK } from './framework'
import { questScopeAbi } from './quest-scope-abi'
import type { WalletCall } from './voting-account'

/**
 * A quest's session on chain (spec ch. 5.4, ADR 0043, 0049, 0050): the
 * schedule the admin writes in `QuestScope`, the delegation window it opens
 * `DELEGATION_DELAY` after the start, and each voice's cast flag (ADR 0042).
 * Times are Unix seconds; `now` is the caller's, ideally the latest block's.
 */

export type QuestSchedule =
  | { kind: 'unscheduled' }
  | { kind: 'scheduled'; start: bigint; end: bigint; delegationOpensAt: bigint }

/** Where a quest stands for the chain, by spec ch. 5.4's table. */
export type SessionWindow = 'unscheduled' | 'before-start' | 'own-voices' | 'delegation-window' | 'ended'

type Reads = Pick<PublicClient, 'readContract'>

const DAY_SECONDS = 86_400n
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Unix seconds of 00:00 UTC on `YYYY-MM-DD`, or null when it is not a calendar day. */
function utcDayStart(day: string): bigint | null {
  const match = ISO_DAY.exec(day)
  if (!match) return null
  const [year, month, date] = match.slice(1).map(Number)
  const ms = Date.UTC(year, month - 1, date)
  const check = new Date(ms)
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null
  return BigInt(ms / 1000)
}

export type ScheduleBounds =
  | { ok: true; start: bigint; end: bigint }
  | { ok: false; reason: 'invalid-date' | 'end-before-start' }

/**
 * The on-chain window for the admin's `starts_on` and `ends_on` days: 00:00
 * UTC of the first, 23:59:59 UTC of the last (ADR 0043).
 */
export function scheduleBounds(startsOn: string, endsOn: string): ScheduleBounds {
  const first = utcDayStart(startsOn)
  const last = utcDayStart(endsOn)
  if (first === null || last === null) return { ok: false, reason: 'invalid-date' }
  if (last < first) return { ok: false, reason: 'end-before-start' }
  return { ok: true, start: first, end: last + DAY_SECONDS - 1n }
}

/** `DELEGATION_DELAY`: seconds between a quest's start and its delegation window, fixed at deployment. */
export async function readDelegationDelay(client: Reads, { questScope }: { questScope: Address }): Promise<bigint> {
  return client.readContract({ address: questScope, abi: questScopeAbi, functionName: 'DELEGATION_DELAY' })
}

/** The quest's schedule in `QuestScope`, with the contract's delegation delay. */
export async function readQuestSchedule(
  client: Reads,
  { questScope, questId }: { questScope: Address; questId: Hex },
): Promise<QuestSchedule> {
  const [[start, end], delay] = await Promise.all([
    client.readContract({ address: questScope, abi: questScopeAbi, functionName: 'schedule', args: [questId] }),
    readDelegationDelay(client, { questScope }),
  ])
  // the contract marks a stored schedule by a non-zero end
  if (end === 0n) return { kind: 'unscheduled' }
  return { kind: 'scheduled', start, end, delegationOpensAt: start + delay }
}

/**
 * The window `now` falls in, with the contract's bounds: a delegated cast
 * passes when `start + DELEGATION_DELAY <= now <= end` (spec ch. 5.5 rule 4).
 */
export function sessionWindow(schedule: QuestSchedule, now: bigint): SessionWindow {
  if (schedule.kind === 'unscheduled') return 'unscheduled'
  if (now < schedule.start) return 'before-start'
  if (now < schedule.delegationOpensAt) return 'own-voices'
  if (now <= schedule.end) return 'delegation-window'
  return 'ended'
}

/** Each wallet's cast flag on the quest: whether a deposit went through the system (ADR 0042). */
export async function readCastFlags(
  client: Reads,
  { questScope, questId, wallets }: { questScope: Address; questId: Hex; wallets: readonly Address[] },
): Promise<Record<Address, boolean>> {
  const flags = await Promise.all(
    wallets.map((wallet) =>
      client.readContract({
        address: questScope,
        abi: questScopeAbi,
        functionName: 'castFlag',
        args: [FRAMEWORK.delegationManager, questId, wallet],
      }),
    ),
  )
  return Object.fromEntries(wallets.map((wallet, i) => [getAddress(wallet), flags[i]]))
}

export type Castability =
  | { castable: true }
  | { castable: false; reason: 'unscheduled' | 'before-window' | 'ended' | 'already-cast' }

/** Whether a delegate may still cast a carried voice on the quest: the window is open and its flag is not set. */
export function voiceCastability({
  schedule,
  cast,
  now,
}: {
  schedule: QuestSchedule
  cast: boolean
  now: bigint
}): Castability {
  const window = sessionWindow(schedule, now)
  if (window === 'unscheduled') return { castable: false, reason: 'unscheduled' }
  if (window === 'ended') return { castable: false, reason: 'ended' }
  if (window !== 'delegation-window') return { castable: false, reason: 'before-window' }
  if (cast) return { castable: false, reason: 'already-cast' }
  return { castable: true }
}

export type ScheduleCheck = { ok: true } | { ok: false; reason: 'no-delegation-window' | 'schedule-locked' }

/**
 * What `setSchedule` would refuse, checked before the popup: a schedule with
 * no delegation window (ADR 0043), or a rewrite once the stored schedule's
 * start has passed (`ScheduleLocked`, ADR 0049).
 */
export function checkNewSchedule({
  start,
  end,
  delay,
  current,
  now,
}: {
  start: bigint
  end: bigint
  delay: bigint
  current: QuestSchedule
  now: bigint
}): ScheduleCheck {
  if (end <= start + delay) return { ok: false, reason: 'no-delegation-window' }
  if (current.kind === 'scheduled' && now >= current.start) return { ok: false, reason: 'schedule-locked' }
  return { ok: true }
}

/** The one wallet that may write schedules: the contract's `Ownable2Step` owner (ADR 0049). */
export async function readScheduleAdmin(client: Reads, { questScope }: { questScope: Address }): Promise<Address> {
  return client.readContract({ address: questScope, abi: questScopeAbi, functionName: 'owner' })
}

/**
 * The `best of` and collection term ids `QuestScope` was deployed with, read
 * on chain: the only source of the ids the app matches quests on (ADR 0039).
 * Lowercased, as the indexer stores term ids.
 */
export async function readQuestTermIds(
  client: Reads,
  { questScope }: { questScope: Address },
): Promise<{ bestOfId: Hex; collectionId: Hex }> {
  const [bestOfId, collectionId] = await Promise.all([
    client.readContract({ address: questScope, abi: questScopeAbi, functionName: 'BEST_OF_ID' }),
    client.readContract({ address: questScope, abi: questScopeAbi, functionName: 'COLLECTION_ID' }),
  ])
  return { bestOfId: bestOfId.toLowerCase() as Hex, collectionId: collectionId.toLowerCase() as Hex } // lowercasing keeps hex
}

/** The admin's `setSchedule(questId, start, end)` transaction. */
export function buildSetScheduleCall({
  questScope,
  questId,
  start,
  end,
}: {
  questScope: Address
  questId: Hex
  start: bigint
  end: bigint
}): WalletCall & { data: Hex } {
  return {
    to: questScope,
    value: 0n,
    data: encodeFunctionData({ abi: questScopeAbi, functionName: 'setSchedule', args: [questId, start, end] }),
  }
}
