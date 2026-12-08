import { getAddress, isAddressEqual, type Address, type Hex } from 'viem'

/**
 * What the Discord notifier tells people about their voice
 * (spec/brainstorm/discord-notifications.md "Events"), as plain values: the
 * chain and indexer reads build them (`.server/notifier.ts`), `messages.ts`
 * words them. Nothing here reads the network.
 */

/** One entry line of a split a delegate cast. */
export type CastLine = { label: string; side: 'for' | 'against'; assets: bigint; percent: number }

/** A delegate cast an owner's voice on a quest: the event that makes the owner's last word usable. */
export type CastNotice = {
  kind: 'cast'
  questId: Hex
  questTitle: string
  owner: Address
  /** The redeemer: the last delegate of a relay chain. */
  delegate: Address
  txHash: Hex
  lines: CastLine[]
  /** TRUST the owner's voting account paid in, wei. */
  total: bigint
  /** The delegate window's close and the quest's end, unix seconds; null when the quest's schedule is unreadable. */
  ownerUntil: bigint | null
}

/** Delegates can vote on a quest from now on. */
export type DelegatesOpenNotice = { kind: 'delegates-open'; questId: Hex; questTitle: string; closesAt: bigint }

/** The last day opened: delegates are done, owners can still change what was cast for them. */
export type LastDayNotice = { kind: 'last-day'; questId: Hex; questTitle: string; end: bigint; owners: Address[] }

/** A delegation or a relay was published: someone carries a new voice. */
export type NewVoiceNotice = {
  kind: 'new-voice'
  owner: Address
  /** Who handed it on: the owner for a delegation, the carrier for a relay. */
  from: Address
  delegate: Address
  relay: boolean
  /** Null: every quest of the collection. */
  questTitle: string | null
  capPerQuest: bigint
  expiresAt: bigint | null
}

export type Notice = CastNotice | DelegatesOpenNotice | LastDayNotice | NewVoiceNotice

// ------------------------------------------------------------------ casts

/** The enforcer's `DelegationUsed`, one per link of a redeemed chain. */
export type UsedLog = { txHash: Hex; questId: Hex; wallet: Address; redeemer: Address }
/** The MultiVault's `Deposited`. */
export type DepositLog = { txHash: Hex; receiver: Address; termId: Hex; assets: bigint }

export type Cast = { txHash: Hex; questId: Hex; owner: Address; delegate: Address; deposits: Array<{ termId: Hex; assets: bigint }> }

/**
 * One cast per transaction, quest and owner: a relay chain emits one
 * `DelegationUsed` per link, all naming the same owner and redeemer. Its
 * deposits are the transaction's `Deposited` credited to that owner. A use
 * with no deposit is left out: there is no split to show.
 */
export function castsFromLogs(used: readonly UsedLog[], deposits: readonly DepositLog[]): Cast[] {
  const casts = new Map<string, Cast>()
  for (const u of used) {
    const key = `${u.txHash}:${u.questId}:${u.wallet}`.toLowerCase()
    if (casts.has(key)) continue
    const own = deposits.filter((d) => d.txHash.toLowerCase() === u.txHash.toLowerCase() && isAddressEqual(d.receiver, u.wallet))
    if (own.length === 0) continue
    casts.set(key, {
      txHash: u.txHash,
      questId: u.questId,
      owner: getAddress(u.wallet),
      delegate: getAddress(u.redeemer),
      deposits: own.map((d) => ({ termId: d.termId, assets: d.assets })),
    })
  }
  return [...casts.values()]
}

/** A quest's entry: its "best of" triple, the counter-triple, and the entry's label. */
export type EntryTerms = { tripleId: Hex; counterId: Hex; label: string | null }

/** Percentages to one decimal that add up to 100: the largest line takes the rounding. */
function percents(parts: readonly bigint[]): number[] {
  const total = parts.reduce((sum, p) => sum + p, 0n)
  if (total === 0n) return parts.map(() => 0)
  const tenths = parts.map((p) => Number((p * 1000n) / total))
  const largest = tenths.indexOf(Math.max(...tenths))
  tenths[largest] += 1000 - tenths.reduce((sum, t) => sum + t, 0)
  return tenths.map((t) => t / 10)
}

/**
 * The split of a cast, largest line first: each deposit named by its entry
 * and side, with its share of what was cast. A deposit on a term that is not
 * one of the quest's entries keeps its place, named "another claim".
 */
export function castLines(deposits: Cast['deposits'], entries: readonly EntryTerms[]): { lines: CastLine[]; total: bigint } {
  const byTerm = new Map<string, { termId: Hex; assets: bigint }>()
  for (const d of deposits) {
    const key = d.termId.toLowerCase()
    byTerm.set(key, { termId: d.termId, assets: (byTerm.get(key)?.assets ?? 0n) + d.assets })
  }
  const merged = [...byTerm.values()].sort((a, b) => (a.assets === b.assets ? 0 : a.assets > b.assets ? -1 : 1))
  const share = percents(merged.map((d) => d.assets))
  const lines = merged.map((d, i): CastLine => {
    const term = d.termId.toLowerCase()
    const entry = entries.find((e) => e.tripleId.toLowerCase() === term || e.counterId.toLowerCase() === term)
    return {
      label: entry ? (entry.label ?? 'an unnamed entry') : 'another claim',
      side: entry && entry.counterId.toLowerCase() === term ? 'against' : 'for',
      assets: d.assets,
      percent: share[i],
    }
  })
  return { lines, total: merged.reduce((sum, d) => sum + d.assets, 0n) }
}

// ------------------------------------------------------------------ timed events

const DAY = 86_400n
/** As the enforcer: delegates vote from start + 3 days to end − 1 day (spec/plan/quest-delegation.md "Quest window"). */
export const DELEGATES_OPEN_AFTER = 3n * DAY
export const DELEGATES_CLOSE_BEFORE = 1n * DAY
/** A timed event is announced within this long of its moment; later, it is skipped: a restart never announces last week. */
export const LATE_BY = 6n * 3600n

/** A quest with a schedule held as timestamp atoms: unix seconds, UTC. */
export type ScheduledQuest = { id: Hex; title: string; start: bigint; end: bigint }

export type Timed = { key: string; kind: 'delegates-open' | 'last-day'; quest: ScheduledQuest; at: bigint }

/**
 * The timed events due at `now` and not announced yet. A quest too short for
 * a delegate window (it would close before it opens) has none.
 */
export function dueTimed(quests: readonly ScheduledQuest[], now: bigint, announced: ReadonlySet<string>): Timed[] {
  return quests.flatMap((quest) => {
    const opensAt = quest.start + DELEGATES_OPEN_AFTER
    const closesAt = quest.end - DELEGATES_CLOSE_BEFORE
    if (closesAt <= opensAt) return []
    const events: Timed[] = [
      { key: `delegates-open:${quest.id.toLowerCase()}:${opensAt}`, kind: 'delegates-open', quest, at: opensAt },
      // the last day opens the second after delegates are done
      { key: `last-day:${quest.id.toLowerCase()}:${closesAt}`, kind: 'last-day', quest, at: closesAt + 1n },
    ]
    return events.filter((e) => e.at <= now && now - e.at <= LATE_BY && !announced.has(e.key))
  })
}
