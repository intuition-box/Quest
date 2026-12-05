import { delegateSuggestions, participationSuggestions } from '@lib/delegation/participation'
import type { GraphqlRequest } from '@lib/delegation/publication'
import { readQuestTermIds } from '@lib/delegation/quest-schedule'
import { loadQuestScope } from '@lib/delegation/quest-scope-manifests'
import { INTUITION, gqlRequest } from '@lib/intuition'
import { useQuestMembers } from '@lib/quest/standings'
import { useQuery } from '@tanstack/react-query'
import type { Address, PublicClient } from 'viem'
import { usePublicClient } from 'wagmi'

const CHAIN_ID = INTUITION.chain.id
/** The chain's `QuestScope` (ADR 0033): it holds the term ids participation matches on (ADR 0039). */
const DEPLOYMENT = loadQuestScope(CHAIN_ID, INTUITION.multivault)

const gql: GraphqlRequest = (query, variables) => gqlRequest<unknown>(query, variables)

/**
 * The delegates to suggest to `owner` (spec ch. 5.1 step 5, ADR 0047):
 * approved members first, then accounts by participation, the owner left
 * out. Any other address stays searchable in the picker. Participation
 * matches quests by the term ids read from `QuestScope`; while it is not
 * deployed, members alone are suggested.
 */
export function useDelegateSuggestions(owner: Address | undefined) {
  // wagmi types the client per configured chain; the delegation services take viem's PublicClient
  const client = usePublicClient({ chainId: CHAIN_ID }) as PublicClient | undefined
  const questScope = DEPLOYMENT.kind === 'deployed' ? DEPLOYMENT.config.questScope : undefined
  const { members, isLoading: loadingMembers, error: membersError } = useQuestMembers()
  const participation = useQuery({
    queryKey: ['delegate-participation', CHAIN_ID, questScope ?? null],
    queryFn: async () => {
      if (!client || !questScope) throw new Error('No QuestScope to read the quest term ids from')
      return participationSuggestions(gql, await readQuestTermIds(client, { questScope }))
    },
    enabled: !!client && !!questScope,
    staleTime: 60_000,
  })
  return {
    suggestions: delegateSuggestions({ members, participants: participation.data ?? [], exclude: owner }),
    isLoading: loadingMembers || participation.isLoading,
    error: membersError ?? participation.error,
  }
}
