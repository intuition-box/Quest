import { useCallback, useMemo } from 'react'

import { accountOpOutcome, accountUserOpHash, buildHandleOpsCall, signAccountUserOp } from '@lib/delegation/account-operation'
import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { resolveDelegatesTo } from '@lib/delegation/publication'
import type { PublishedContext } from '@lib/delegation/published-delegations'
import { delegationClient } from '@lib/delegation/rpc-client'
import { preflightCall } from '@lib/delegation/vote'
import type { WalletCall } from '@lib/delegation/voting-account'
import { walletFailure } from '@lib/delegation/wallet-errors'
import { gqlRequest } from '@lib/intuition/graphql'
import { useMultivault } from '@lib/intuition/multivault'
import { INTUITION } from '@lib/intuition/network'
import type { GraphqlRequest } from '@lib/quest/schedule'
import { useQueryClient } from '@tanstack/react-query'
import type { Hex, PublicClient, TransactionReceipt } from 'viem'
import type { UserOperation } from 'viem/account-abstraction'
import { useAccount, useConfig } from 'wagmi'
import { getWalletClient } from 'wagmi/actions'

/**
 * What every delegation hook shares (spec/plan/quest-delegation.md, ADRs
 * 0012-0015): the connected wallet, a client for the Intuition chain, the
 * chain's `QuestVoteEnforcer` deployment, and the two ways the wallet writes:
 * a plain transaction, simulated first, and its voting account's user
 * operation, signed and sent through `handleOps` by the wallet itself.
 */

export const DELEGATION_CHAIN_ID = INTUITION.chain.id

/** Every delegation query sits under this key: one invalidation refreshes them all after a write. */
export const DELEGATION_KEY = ['delegation', DELEGATION_CHAIN_ID] as const

/**
 * Every delegation query's freshness: the RPC limits requests, so a failed
 * read is retried once, a read stays fresh for 30 s, and focusing the window
 * does not refetch; a write refetches through `refresh`.
 */
export const DELEGATION_QUERY = { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } as const

/** The app's indexer request, typed as the delegation services take it. */
export const indexerRequest: GraphqlRequest = (query, variables) => gqlRequest(query, variables)

/** Rethrows a wallet failure under its real cause (4100, wrong network). */
const named = (error: unknown): never => {
  const cause = walletFailure(error, INTUITION.chain)
  throw cause ? new Error(cause) : error
}

/** The context of the published-delegation reads, once the `delegates to` predicate is resolved. */
export type Published =
  | { kind: 'found'; ctx: PublishedContext }
  | { kind: 'predicate-missing'; label: string }

export function useDelegationEnv() {
  const { address: wallet } = useAccount()
  // one batched client for every delegation read (rpc-client.ts), not wagmi's unbatched transport
  const client: PublicClient | undefined = useMemo(() => delegationClient(), [])
  const wagmiConfig = useConfig()
  const { requireAccount } = useMultivault()
  const queryClient = useQueryClient()
  const deployment = useMemo(() => loadQuestVoteEnforcer(DELEGATION_CHAIN_ID, INTUITION.multivault), [])
  /** Where log scans start: the enforcer's deployment block; null where it is not deployed. */
  const scanFrom = deployment.kind === 'deployed' ? deployment.deployBlock : null

  /** The reads of what was published on the graph, or why there are none. */
  const published = useCallback(async (): Promise<Published> => {
    if (!client) throw new Error(`No connection to ${INTUITION.chain.name}`)
    if (deployment.kind !== 'deployed') throw new Error('QuestVoteEnforcer is not deployed on this network')
    const predicate = await resolveDelegatesTo(indexerRequest)
    if (predicate.kind === 'predicate-missing') return predicate
    return {
      kind: 'found',
      ctx: { gql: indexerRequest, client, config: deployment.config, predicateId: predicate.predicateId },
    }
  }, [client, deployment])

  /**
   * Re-authorizes the site and moves the wallet to the Intuition chain, as
   * every other write of the app does, then takes the wallet client for that
   * chain: read after the switch, never from a render before it.
   */
  const ready = useCallback(async () => {
    if (!wallet || !client) throw new Error('Connect a wallet first')
    await requireAccount().catch(named)
    const walletClient = await getWalletClient(wagmiConfig, { chainId: DELEGATION_CHAIN_ID, account: wallet }).catch(named)
    return { wallet, client, walletClient }
  }, [wallet, client, wagmiConfig, requireAccount])

  /** Simulates the call from the wallet, sends it and waits; a revert carries its reason. */
  const send = useCallback(
    async (call: WalletCall & { gas?: bigint }): Promise<{ hash: Hex; receipt: TransactionReceipt }> => {
      const { wallet: from, client: c, walletClient } = await ready()
      const check = await preflightCall(c, from, call)
      if (!check.ok) throw new Error(check.message)
      const hash = await walletClient
        .sendTransaction({
          account: walletClient.account,
          chain: INTUITION.chain,
          to: call.to,
          data: call.data,
          value: call.value,
          gas: call.gas,
        })
        .catch(named)
      const receipt = await c.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`)
      return { hash, receipt }
    },
    [ready],
  )

  /**
   * Runs the voting account's own operation (ADR 0012): the wallet signs it,
   * then sends `handleOps` as its own transaction. The outer transaction
   * succeeds even when the account's call reverts, so the outcome is read
   * from the EntryPoint's events.
   */
  const runAccountOp = useCallback(
    async (userOperation: UserOperation<'0.7'>): Promise<Hex> => {
      const { wallet: beneficiary, walletClient } = await ready()
      const signed = await signAccountUserOp(walletClient, { chainId: DELEGATION_CHAIN_ID, userOperation }).catch(named)
      const { hash, receipt } = await send(buildHandleOpsCall({ userOperation: signed, beneficiary }))
      const outcome = accountOpOutcome(receipt.logs, accountUserOpHash(DELEGATION_CHAIN_ID, signed))
      if (!outcome.ok) throw new Error(outcome.message)
      return hash
    },
    [ready, send],
  )

  /** Refetches every delegation read after a write. */
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: DELEGATION_KEY }), [queryClient])

  return {
    wallet,
    client,
    deployment,
    scanFrom,
    published,
    ready,
    send,
    runAccountOp,
    refresh,
  }
}
