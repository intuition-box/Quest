import { BEST_OF, QUEST_COLLECTION } from '@consts/general'
import { delegateSuggestions, participationSuggestions } from '@lib/delegation/participation'
import type { GraphqlRequest } from '@lib/delegation/publication'
import { INTUITION, gqlRequest } from '@lib/intuition'
import { useQuestMembers } from '@lib/quest/standings'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'

const gql: GraphqlRequest = (query, variables) => gqlRequest<unknown>(query, variables)

/**
 * The delegates to suggest to `owner` (spec ch. 5.1 step 5, ADR 0047):
 * approved members first, then accounts by participation, the owner left
 * out. Any other address stays searchable in the picker.
 */
export function useDelegateSuggestions(owner: Address | undefined) {
  const { members, isLoading: loadingMembers, error: membersError } = useQuestMembers()
  const participation = useQuery({
    queryKey: ['delegate-participation', INTUITION.chain.id],
    queryFn: () => participationSuggestions(gql, { bestOf: BEST_OF, collection: QUEST_COLLECTION }),
    staleTime: 60_000,
  })
  return {
    suggestions: delegateSuggestions({ members, participants: participation.data ?? [], exclude: owner }),
    isLoading: loadingMembers || participation.isLoading,
    error: membersError ?? participation.error,
  }
}
