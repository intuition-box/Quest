import { lastEndedQuests, readDelegateSignals, type DelegateSignal } from '@lib/delegation/delegate-signal'
import { useQuery } from '@tanstack/react-query'
import { getAddress, type Address } from 'viem'

import { indexerRequest } from './useDelegationEnv'

/**
 * The signal on each delegate shown in "My delegates" (ADR 0021): one indexer
 * query for all of them over the last 5 ended quests. It reads only when the
 * list of delegates or of ended quests changes, and never polls: a quest that
 * ended does not change its past votes enough to be worth a request.
 */
export function useDelegateSignals({
  quests,
  delegates,
  members,
  curveId,
}: {
  quests: ReadonlyArray<{ id: string; title: string; status: string; endDate: string }>
  delegates: readonly Address[]
  members: readonly string[]
  curveId: string
}) {
  const ended = lastEndedQuests(quests)
  const shown = [...new Set(delegates.map((d) => getAddress(d)))].sort()
  const query = useQuery({
    queryKey: ['delegate-signal', curveId, ended.map((q) => q.id), shown, [...members].map((m) => m.toLowerCase()).sort()],
    queryFn: () => readDelegateSignals(indexerRequest, { quests: ended, delegates: shown, members, curveId }),
    enabled: ended.length > 0 && shown.length > 0,
    retry: 1,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
  const signals: Record<string, DelegateSignal> = {}
  for (const s of query.data ?? []) signals[s.delegate] = s
  return { signals, isLoading: query.isLoading, error: query.error }
}
