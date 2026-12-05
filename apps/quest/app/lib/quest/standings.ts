import {
  BEST_OF,
  MEMBER_ORGS,
  MEMBER_PREDICATES,
  QUEST_ADMINS,
} from '@consts/general'
import { useCurveId, useIntuitionQuery } from '@lib/intuition'
import { getAddress, isAddress } from 'viem'

/**
 * Live winner split of a quest, from member votes only.
 *
 * - Members: accounts with an (account, "is member of", "intuition.box") claim
 *   that a quest admin backs with a FOR stake.
 * - One member, 100% of the vote: each member's stakes on the quest's entries
 *   (FOR and AGAINST) are normalised to sum to 1, whatever the amounts. 1 TRUST
 *   over ten entries weighs the same as 1000 TRUST on one.
 * - Entry score = Σ over members of (FOR share − AGAINST share), floored at 0.
 * - The top 3 entries share the reward in proportion to their scores.
 */

const WINNERS = 3

const MEMBERS = /* GraphQL */ `
  query QuestMembers($where: triples_bool_exp!, $admins: [String!]!) {
    triples(where: $where, limit: 1000) {
      subject {
        data
      }
      positions(where: { account_id: { _in: $admins }, shares: { _gt: "0" } }) {
        account_id
      }
    }
  }
`
type MembersData = {
  triples: Array<{ subject: { data: string | null } | null; positions: Array<{ account_id: string }> }>
}

const STANDINGS = /* GraphQL */ `
  query QuestStandings($questId: String!, $members: [String!]!, $curveId: numeric!) {
    triples(
      where: { object_id: { _eq: $questId }, predicate: { label: { _eq: "${BEST_OF}" } } }
      limit: 250
    ) {
      term_id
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
      positions(where: { account_id: { _in: $members }, curve_id: { _eq: $curveId } }) {
        account_id
        shares
      }
      counter_positions(where: { account_id: { _in: $members }, curve_id: { _eq: $curveId } }) {
        account_id
        shares
      }
    }
  }
`
type Price = { vaults: Array<{ current_share_price: string }> } | null
type Pos = Array<{ account_id: string; shares: string }>
type StandingsData = {
  triples: Array<{
    term_id: string
    subject: { term_id: string; label: string | null } | null
    term: Price
    counter_term: Price
    positions: Pos
    counter_positions: Pos
  }>
}

export type Standing = {
  /** the entry's "best of" triple */
  tripleId: string
  entryId: string
  label: string
  /** sum of member vote shares (one member = 1) */
  score: number
  /** same, before flooring at 0 (AGAINST can outweigh FOR) */
  net: number
  /** members who staked on this entry, either side */
  voters: number
  /** share of the reward, 0–1 (top 3 only) */
  split: number
  rank: number
  /** members' stakes on this entry, in wei, and how many members per side */
  memberFor: bigint
  memberAgainst: bigint
  membersFor: number
  membersAgainst: number
}

/** Value of a position (shares × share price), in wei. */
const wei = (shares: string, price: Price) => {
  const p = price?.vaults[0]?.current_share_price
  return p ? (BigInt(shares) * BigInt(p)) / 10n ** 18n : 0n
}
/** Same, in TRUST as a float. */
const value = (shares: string, price: Price) => Number(wei(shares, price)) / 1e18

export function useQuestMembers() {
  const admins = QUEST_ADMINS.filter((a) => isAddress(a)).map((a) => getAddress(a))
  const q = useIntuitionQuery<MembersData, { where: unknown; admins: string[] }>(
    ['quest-members'],
    MEMBERS,
    {
      where: {
        predicate: { label: { _in: MEMBER_PREDICATES } },
        object: { label: { _in: MEMBER_ORGS } },
        subject: { type: { _eq: 'Account' } },
      },
      admins,
    },
    { enabled: admins.length > 0 },
  )
  const members = [
    ...new Set(
      (q.data?.triples ?? [])
        .filter((t) => t.positions.length > 0 && t.subject?.data && isAddress(t.subject.data))
        .map((t) => getAddress(t.subject!.data!)),
    ),
  ]
  return { members, isLoading: admins.length > 0 && q.isLoading, error: q.error }
}

export function useQuestStandings(questId: string | undefined) {
  const curveId = useCurveId()
  const { members, isLoading: loadingMembers, error: membersError } = useQuestMembers()

  const q = useIntuitionQuery<StandingsData, { questId: string; members: string[]; curveId: string }>(
    ['quest-standings'],
    STANDINGS,
    { questId: questId ?? '', members, curveId },
    { enabled: !!questId && !loadingMembers },
  )

  const triples = q.data?.triples ?? []

  // each member's total stake on this quest (FOR + AGAINST): their 100%
  const totals = new Map<string, number>()
  const add = (a: string, v: number) => totals.set(a, (totals.get(a) ?? 0) + v)
  for (const t of triples) {
    t.positions.forEach((p) => add(p.account_id, value(p.shares, t.term)))
    t.counter_positions.forEach((p) => add(p.account_id, value(p.shares, t.counter_term)))
  }
  const share = (a: string, v: number) => (totals.get(a) ? v / totals.get(a)! : 0)

  const scored = triples
    .map((t) => {
      const pro = t.positions.reduce((s, p) => s + share(p.account_id, value(p.shares, t.term)), 0)
      const con = t.counter_positions.reduce(
        (s, p) => s + share(p.account_id, value(p.shares, t.counter_term)),
        0,
      )
      return {
        tripleId: t.term_id,
        entryId: t.subject?.term_id ?? '',
        label: t.subject?.label ?? 'Untitled entry',
        score: Math.max(0, pro - con),
        net: pro - con,
        voters: new Set([...t.positions, ...t.counter_positions].map((p) => p.account_id)).size,
        memberFor: t.positions.reduce((s, p) => s + wei(p.shares, t.term), 0n),
        memberAgainst: t.counter_positions.reduce((s, p) => s + wei(p.shares, t.counter_term), 0n),
        membersFor: t.positions.length,
        membersAgainst: t.counter_positions.length,
      }
    })
    .sort((a, b) => b.score - a.score)

  const winners = scored.filter((s) => s.score > 0).slice(0, WINNERS)
  const winnersScore = winners.reduce((s, w) => s + w.score, 0)
  const standings: Standing[] = scored.map((s, i) => ({
    ...s,
    rank: i + 1,
    split: i < winners.length && winnersScore > 0 ? s.score / winnersScore : 0,
  }))

  return {
    standings,
    members,
    /** members who voted on at least one entry of this quest */
    memberVoters: [...totals.entries()].filter(([, v]) => v > 0).length,
    isLoading: loadingMembers || (!!questId && q.isLoading),
    error: membersError || q.error,
  }
}
