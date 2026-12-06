import { readCarriedVoices, type CarriedVoice } from '@lib/delegation/carried-voices'
import { useQuery } from '@tanstack/react-query'

import { DELEGATION_KEY, useDelegationEnv } from './useDelegationEnv'

/**
 * The voices the connected wallet carries (spec/plan/profile.md "Decided" 6):
 * every delegation and relay published to it that verifies on chain, with its
 * owner, domain, cap per quest and the budget left on the owner's voting
 * account. Receiving needs no signature. A revoked or expired one is not
 * shown (spec/plan/delegate-phase.md "Flow" 4).
 */

export type CarriedVoices = { kind: 'predicate-missing'; label: string } | { kind: 'found'; voices: CarriedVoice[] }

export function useCarriedVoices() {
  const { wallet, client, deployment, published } = useDelegationEnv()
  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'carried', wallet ?? null],
    queryFn: async (): Promise<CarriedVoices> => {
      if (!wallet || !client) throw new Error('Connect a wallet first')
      const reads = await published()
      if (reads.kind === 'predicate-missing') return reads
      const now = BigInt(Math.floor(Date.now() / 1000))
      return { kind: 'found', voices: await readCarriedVoices(reads.ctx, client, wallet, now) }
    },
    enabled: !!wallet && !!client && deployment.kind === 'deployed',
    staleTime: 30_000,
  })
  return { data: query.data, isLoading: query.isLoading, error: query.error }
}
