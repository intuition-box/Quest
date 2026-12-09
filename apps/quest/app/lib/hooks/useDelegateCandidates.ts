import { useMemo } from 'react'

import { delegateSuggestions, participationSuggestions, type DelegateSuggestion } from '@lib/delegation/participation'
import { useQuestMembers } from '@lib/quest/standings'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'

import { DELEGATION_KEY, indexerRequest, useDelegationEnv } from './useDelegationEnv'

/**
 * Who the onboarding offers as delegates (ADR 0013, ADR 0034): every approved
 * member first, then the other accounts that voted on a quest, each group by
 * participation. The wallet asking is left out. Needs no wallet.
 */
export function useDelegateCandidates(exclude?: Address) {
  const { deployment } = useDelegationEnv()
  const { members, isLoading: loadingMembers, error: membersError } = useQuestMembers()
  const ids = deployment.kind === 'deployed' ? { bestOfId: deployment.config.bestOfId, collectionId: deployment.config.collectionId } : null

  const voters = useQuery({
    queryKey: [...DELEGATION_KEY, 'participation'],
    queryFn: () => participationSuggestions(indexerRequest, ids!),
    enabled: !!ids,
    staleTime: 60_000,
  })

  const memberKey = members.join(',')
  const candidates: DelegateSuggestion[] = useMemo(
    () => delegateSuggestions({ members, participants: voters.data ?? [], exclude }),
    // the member list is rebuilt each render; its content is the key
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [memberKey, voters.data, exclude],
  )

  return {
    candidates,
    memberCount: members.length,
    isLoading: loadingMembers || (!!ids && voters.isLoading),
    error: membersError ?? voters.error,
  }
}
