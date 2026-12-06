import { BEST_OF, QUEST_ADMINS } from '@consts/general'
import { MEMBERSHIP_WHERE } from '@lib/quest/members'
import { useCurveId, useIntuitionQuery } from '@lib/intuition'
import { getAddress, isAddress } from 'viem'

import { computeStandings, membersOfClaims, type StandingsTriple } from './standings-formula'

export type { Standing } from './standings-formula'

/**
 * Live winner split of a quest, from member votes only. The formula lives in
 * `standings-formula.ts`, shared with the resolution script.
 */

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
type StandingsData = { triples: StandingsTriple[] }

export function useQuestMembers() {
  const admins = QUEST_ADMINS.filter((a) => isAddress(a)).map((a) => getAddress(a))
  const q = useIntuitionQuery<MembersData, { where: unknown; admins: string[] }>(
    ['quest-members'],
    MEMBERS,
    {
      where: MEMBERSHIP_WHERE,
      admins,
    },
    { enabled: admins.length > 0, live: true },
  )
  const members = membersOfClaims(q.data?.triples ?? [])
  return { members, isLoading: admins.length > 0 && q.isLoading, error: q.error }
}

export function useQuestStandings(questId: string | undefined) {
  const curveId = useCurveId()
  const { members, isLoading: loadingMembers, error: membersError } = useQuestMembers()

  const q = useIntuitionQuery<StandingsData, { questId: string; members: string[]; curveId: string }>(
    ['quest-standings'],
    STANDINGS,
    { questId: questId ?? '', members, curveId },
    { enabled: !!questId && !loadingMembers, live: true },
  )

  const { standings, memberVoters } = computeStandings(q.data?.triples ?? [])

  return {
    standings,
    members,
    /** members who voted on at least one entry of this quest */
    memberVoters,
    isLoading: loadingMembers || (!!questId && q.isLoading),
    error: membersError || q.error,
  }
}
