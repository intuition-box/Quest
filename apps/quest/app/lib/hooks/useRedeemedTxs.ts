import { useMemo } from 'react'

import { managerOf } from '@lib/delegation/delegation-manager'
import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { readRedeemedTxHashes } from '@lib/delegation/redeemed-votes'
import { delegationClient } from '@lib/delegation/rpc-client'
import { INTUITION } from '@lib/intuition/network'
import { useQuery } from '@tanstack/react-query'
import type { Address, Hex } from 'viem'

import { DELEGATION_CHAIN_ID, DELEGATION_KEY, DELEGATION_QUERY } from './useDelegationEnv'

const NONE: readonly Hex[] = []

/**
 * The transactions `wallet` redeemed as a delegate (ADR 0023), for its
 * History: one log read per wallet, kept as every delegation query is.
 * `settled` is false while the read is pending; a failed read settles with
 * no hash, so the History still shows the wallet's own activity. No wallet,
 * or no enforcer on this chain: settled, nothing to read.
 */
export function useRedeemedTxs(wallet: Address | null): { settled: boolean; hashes: readonly Hex[] } {
  const deployment = useMemo(() => loadQuestVoteEnforcer(DELEGATION_CHAIN_ID, INTUITION.multivault), [])
  const fromBlock = deployment.kind === 'deployed' ? deployment.deployBlock : null
  const enabled = !!wallet && fromBlock !== null
  const query = useQuery({
    queryKey: [...DELEGATION_KEY, 'redeemed-txs', wallet],
    queryFn: async (): Promise<readonly Hex[]> => {
      // `enabled` holds both: the query runs only with a wallet and a deployment
      if (!wallet || fromBlock === null) return NONE
      // a carried vote is redeemed by the wallet's delegation manager; the wallet itself redeemed the earlier ones
      const client = delegationClient()
      const manager = await managerOf(DELEGATION_CHAIN_ID, wallet)
      const [byManager, byWallet] = await Promise.all([
        readRedeemedTxHashes(client, { redeemer: manager, fromBlock }),
        readRedeemedTxHashes(client, { redeemer: wallet, fromBlock }),
      ])
      return [...new Set([...byManager, ...byWallet])]
    },
    enabled,
    ...DELEGATION_QUERY,
  })
  return {
    settled: !enabled || query.isSuccess || query.isError,
    // react-query keeps `data` referentially stable while its content is unchanged
    hashes: query.data ?? NONE,
  }
}
