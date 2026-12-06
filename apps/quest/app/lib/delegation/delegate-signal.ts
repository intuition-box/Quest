import { getAddress, isAddress, type Address } from 'viem'
import { z } from 'zod'

import { BEST_OF } from '@consts/general'
import { scoreStandings, wei, type StandingsTriple } from '@lib/quest/score-standings'
import type { GraphqlRequest } from '@lib/quest/schedule'

/**
 * The signal on a delegate (ADR 0021, spec/plan/profile.md "Decided" 2): how a
 * delegate voted on the last 5 ended quests, and how often its choice ended in
 * the top 3. It is what the owner reads before picking a delegate.
 *
 * - The quests are the 5 newest ended ones; a quest the delegate did not vote
 *   on stays in the list, with no choice.
 * - Its choice on a quest is the entry it backs (FOR) with its largest stake,
 *   valued at the vault's current price; the percentage is that stake over its
 *   whole stake on the quest, FOR and AGAINST, the base the standings use.
 * - "Top 3" is the standings of lib/quest/score-standings.ts, from the
 *   members' positions: the choice is in the top 3 when its entry shares in the
 *   reward.
 */

/** Ended quests shown per delegate. */
export const SIGNAL_QUESTS = 5

export type SignalQuest = { id: string; title: string }
export type SignalTriple = StandingsTriple & { object_id: string }

export type QuestVote = {
  questId: string
  title: string
  /** The entry the delegate backs most on this quest; null when it did not vote FOR any. */
  choice: { entryId: string; label: string } | null
  /** Its stake on the choice as a whole percent of its stake on the quest; null with no choice. */
  percent: number | null
  /** The choice shares in the reward at the quest's standings. */
  top3: boolean
}

export type DelegateSignal = {
  delegate: Address
  /** One per ended quest, newest first. */
  votes: QuestVote[]
  /** Quests of `votes` the delegate backed an entry on. */
  voted: number
  /** Of those, the ones whose choice ended in the top 3. */
  top3: number
}

/** The newest ended quests, `count` at most. */
export function lastEndedQuests<Q extends { id: string; title: string; status: string; endDate: string }>(
  quests: readonly Q[],
  count = SIGNAL_QUESTS,
): SignalQuest[] {
  return quests
    .filter((q) => q.status === 'past' && q.endDate !== '')
    .sort((a, b) => Date.parse(b.endDate) - Date.parse(a.endDate))
    .slice(0, count)
    .map((q) => ({ id: q.id, title: q.title }))
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Pure: the signals of `delegates` from the triples of the quests, whose positions hold the members and the delegates. */
export function delegateSignals({
  quests,
  delegates,
  members,
  triples,
}: {
  quests: readonly SignalQuest[]
  delegates: readonly Address[]
  members: readonly string[]
  triples: readonly SignalTriple[]
}): DelegateSignal[] {
  const isMember = (account: string) => members.some((m) => same(m, account))
  const perQuest = quests.map((quest) => {
    const own = triples.filter((t) => same(t.object_id, quest.id))
    const { standings } = scoreStandings(
      own.map((t) => ({
        ...t,
        positions: t.positions.filter((p) => isMember(p.account_id)),
        counter_positions: t.counter_positions.filter((p) => isMember(p.account_id)),
      })),
    )
    return { quest, own, winners: new Set(standings.filter((s) => s.split > 0).map((s) => s.entryId)) }
  })

  return delegates.map((delegate) => {
    const votes = perQuest.map(({ quest, own, winners }): QuestVote => {
      let total = 0n
      let best: { entryId: string; label: string; stake: bigint } | null = null
      for (const t of own) {
        const forStake = t.positions.filter((p) => same(p.account_id, delegate)).reduce((s, p) => s + wei(p.shares, t.term), 0n)
        const against = t.counter_positions.filter((p) => same(p.account_id, delegate)).reduce((s, p) => s + wei(p.shares, t.counter_term), 0n)
        total += forStake + against
        if (forStake > 0n && (!best || forStake > best.stake)) {
          best = { entryId: t.subject?.term_id ?? '', label: t.subject?.label ?? 'Untitled entry', stake: forStake }
        }
      }
      if (!best || total === 0n) return { questId: quest.id, title: quest.title, choice: null, percent: null, top3: false }
      return {
        questId: quest.id,
        title: quest.title,
        choice: { entryId: best.entryId, label: best.label },
        percent: Number((best.stake * 100n + total / 2n) / total),
        top3: winners.has(best.entryId),
      }
    })
    return {
      delegate,
      votes,
      voted: votes.filter((v) => v.choice).length,
      top3: votes.filter((v) => v.top3).length,
    }
  })
}

/** Triples read at most over the quests: 5 quests of up to 200 entries. */
const TRIPLE_LIMIT = 1000

const SIGNAL_POSITIONS = /* GraphQL */ `
  query DelegateSignals($questIds: [String!]!, $accounts: [String!]!, $curveId: numeric!) {
    triples(
      where: { object_id: { _in: $questIds }, predicate: { label: { _eq: "${BEST_OF}" } } }
      limit: ${TRIPLE_LIMIT}
    ) {
      term_id
      object_id
      subject {
        term_id
        label
      }
      term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          current_share_price
        }
      }
      counter_term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          current_share_price
        }
      }
      positions(where: { account_id: { _in: $accounts }, curve_id: { _eq: $curveId } }) {
        account_id
        shares
      }
      counter_positions(where: { account_id: { _in: $accounts }, curve_id: { _eq: $curveId } }) {
        account_id
        shares
      }
    }
  }
`

const price = z.object({ vaults: z.array(z.object({ current_share_price: z.string() })) }).nullable()
const positions = z.array(z.object({ account_id: z.string(), shares: z.string() }))
const answer = z.object({
  triples: z.array(
    z.object({
      term_id: z.string(),
      object_id: z.string(),
      subject: z.object({ term_id: z.string(), label: z.string().nullable() }).nullable(),
      term: price,
      counter_term: price,
      positions,
      counter_positions: positions,
    }),
  ),
})

/**
 * The signal of every delegate in one indexer query (ADR 0019 budget): the
 * triples of the ended quests with the positions of the delegates and of the
 * members, who rank the entries. No delegate or no ended quest asks nothing.
 */
export async function readDelegateSignals(
  gql: GraphqlRequest,
  {
    quests,
    delegates,
    members,
    curveId,
  }: { quests: readonly SignalQuest[]; delegates: readonly Address[]; members: readonly string[]; curveId: string },
): Promise<DelegateSignal[]> {
  if (quests.length === 0 || delegates.length === 0) return []
  const accounts = [...new Set([...delegates, ...members].filter((a) => isAddress(a, { strict: false })).map((a) => getAddress(a)))]
  const { triples } = answer.parse(await gql(SIGNAL_POSITIONS, { questIds: quests.map((q) => q.id), accounts, curveId }))
  return delegateSignals({ quests, delegates, members, triples })
}
