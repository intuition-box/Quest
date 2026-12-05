import { useCallback } from 'react'

import { loadQuestScope } from '@lib/delegation/quest-scope-manifests'
import {
  buildSetScheduleCall,
  checkNewSchedule,
  readDelegationDelay,
  readQuestSchedule,
  readScheduleAdmin,
  scheduleBounds,
} from '@lib/delegation/quest-schedule'
import { preflightCall } from '@lib/delegation/vote'
import { walletFailure } from '@lib/delegation/wallet-errors'
import { INTUITION, useMultivault } from '@lib/intuition'
import { useQuery } from '@tanstack/react-query'
import { isAddressEqual, type Hex, type PublicClient } from 'viem'
import { useAccount, useConfig, usePublicClient } from 'wagmi'
import { getWalletClient } from 'wagmi/actions'

const CHAIN_ID = INTUITION.chain.id
/** The chain's `QuestScope`, from the manifest shipped with the app (ADR 0033). */
const DEPLOYMENT = loadQuestScope(CHAIN_ID, INTUITION.multivault)

/** Why a schedule cannot be written, in the words the admin sees (ADR 0043, 0049). */
const REFUSALS = {
  'invalid-date': 'The dates are not valid calendar days.',
  'end-before-start': 'The end date is before the start date.',
  'schedule-locked': 'This quest has started: its on-chain schedule is fixed.',
} as const

const DAY_SECONDS = 86_400n

/** Rethrows a wallet failure under its real cause (4100, wrong network). */
const named = (error: unknown): never => {
  const cause = walletFailure(error, INTUITION.chain)
  throw cause ? new Error(cause) : error
}

/**
 * The on-chain half of scheduling a quest (spec ch. 5.4, ADR 0043, 0049,
 * 0050): only `QuestScope`'s owner may call `setSchedule`, with the window of
 * the `starts_on` and `ends_on` days the admin also writes as triples.
 */
export function useSetSchedule() {
  const { address: wallet } = useAccount()
  // wagmi types the client per configured chain; the delegation services take viem's PublicClient
  const client = usePublicClient({ chainId: CHAIN_ID }) as PublicClient | undefined
  const config = useConfig()
  const { requireAccount } = useMultivault()
  const questScope = DEPLOYMENT.kind === 'deployed' ? DEPLOYMENT.config.questScope : undefined

  const admin = useQuery({
    queryKey: ['quest-scope-admin', CHAIN_ID, questScope ?? null],
    queryFn: () => {
      if (!client || !questScope) throw new Error('QuestScope is not deployed on this chain')
      return readScheduleAdmin(client, { questScope })
    },
    enabled: !!client && !!questScope,
    staleTime: 60_000,
  })

  const isAdmin = !!wallet && !!admin.data && isAddressEqual(admin.data, wallet)

  /** Checks, simulates, then sends `setSchedule` from the admin's wallet; a refusal throws its reason. */
  const setSchedule = useCallback(
    async (questId: Hex, { startsOn, endsOn }: { startsOn: string; endsOn: string }) => {
      if (!client || !wallet) throw new Error('Connect a wallet first')
      if (!questScope) throw new Error('QuestScope is not deployed on this chain')
      if (!isAdmin) throw new Error('Only the QuestScope admin can write a schedule on chain')
      const bounds = scheduleBounds(startsOn, endsOn)
      if (!bounds.ok) throw new Error(REFUSALS[bounds.reason])
      const [current, delay, block] = await Promise.all([
        readQuestSchedule(client, { questScope, questId }),
        readDelegationDelay(client, { questScope }),
        client.getBlock(),
      ])
      const check = checkNewSchedule({ start: bounds.start, end: bounds.end, delay, current, now: block.timestamp })
      if (!check.ok) {
        throw new Error(
          check.reason === 'no-delegation-window'
            ? `The quest must last more than ${delay / DAY_SECONDS} days so delegates can vote.`
            : REFUSALS[check.reason],
        )
      }

      const call = buildSetScheduleCall({ questScope, questId, start: bounds.start, end: bounds.end })
      await requireAccount().catch(named)
      const preflight = await preflightCall(client, wallet, call)
      if (!preflight.ok) throw new Error(`Transaction would revert: ${preflight.reason}`)
      const walletClient = await getWalletClient(config, { chainId: CHAIN_ID, account: wallet }).catch(named)
      const hash = await walletClient
        .sendTransaction({ account: walletClient.account, chain: INTUITION.chain, ...call })
        .catch(named)
      const receipt = await client.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`)
      return { hash, receipt }
    },
    [client, wallet, questScope, isAdmin, requireAccount, config],
  )

  return { deployment: DEPLOYMENT, admin: admin.data, isAdmin, isLoading: admin.isLoading, setSchedule }
}
