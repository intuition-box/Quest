import { readCastBy } from '@lib/delegation/cast-history'
import { deriveVotingAccount } from '@lib/delegation/voting-account'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'

import { DELEGATION_CHAIN_ID, DELEGATION_KEY, useDelegationEnv } from './useDelegationEnv'

/**
 * Which of a wallet's votes a delegate cast (spec/plan/profile.md "Decided"
 * 7): transaction hash → delegate, from the `RedeemedDelegation` events
 * rooted at the wallet's voting account. Empty until the wallet delegates.
 */
export function useCastBy(wallet: Address | undefined) {
  const { client } = useDelegationEnv()
  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'cast-by', wallet ?? null],
    queryFn: async () => {
      if (!client || !wallet) throw new Error('Connect a wallet first')
      const { address: votingAccount } = await deriveVotingAccount(DELEGATION_CHAIN_ID, wallet)
      return readCastBy(client, { votingAccount })
    },
    enabled: !!client && !!wallet,
    staleTime: 30_000,
  })
  return query.data ?? {}
}
