import { loadQuestScope } from '@lib/delegation/quest-scope-manifests'
import {
  readCastFlags,
  readQuestSchedule,
  sessionWindow,
  voiceCastability,
  type Castability,
} from '@lib/delegation/quest-schedule'
import { INTUITION } from '@lib/intuition'
import { useQuery } from '@tanstack/react-query'
import { getAddress, type Address, type Hex, type PublicClient } from 'viem'
import { usePublicClient } from 'wagmi'

const CHAIN_ID = INTUITION.chain.id
/** The chain's `QuestScope`, from the manifest shipped with the app (ADR 0033). */
const DEPLOYMENT = loadQuestScope(CHAIN_ID, INTUITION.multivault)

/**
 * A quest's session as the chain sees it (spec ch. 5.4, ADR 0050): its
 * schedule in `QuestScope`, the window the latest block falls in, and, for
 * `wallets`, each voice's cast flag and whether a delegate may still cast it.
 * While `QuestScope` is not deployed, it says so and reads nothing.
 */
export function useQuestSession(questId: Hex | undefined, wallets: readonly Address[] = []) {
  // wagmi types the client per configured chain; the delegation services take viem's PublicClient
  const client = usePublicClient({ chainId: CHAIN_ID }) as PublicClient | undefined
  const questScope = DEPLOYMENT.kind === 'deployed' ? DEPLOYMENT.config.questScope : undefined
  const keyed = wallets.map((w) => getAddress(w))

  const query = useQuery({
    queryKey: ['quest-session', CHAIN_ID, questScope ?? null, questId ?? null, keyed],
    queryFn: async () => {
      if (!client || !questScope || !questId) throw new Error('No QuestScope or quest to read')
      const [schedule, block, castFlags] = await Promise.all([
        readQuestSchedule(client, { questScope, questId }),
        client.getBlock(),
        readCastFlags(client, { questScope, questId, wallets: keyed }),
      ])
      return { schedule, now: block.timestamp, castFlags }
    },
    enabled: !!client && !!questScope && !!questId,
    staleTime: 15_000,
  })

  const data = query.data
  const castability = (wallet: Address): Castability | undefined =>
    data ? voiceCastability({ schedule: data.schedule, cast: !!data.castFlags[getAddress(wallet)], now: data.now }) : undefined

  return {
    deployment: DEPLOYMENT,
    schedule: data?.schedule,
    window: data ? sessionWindow(data.schedule, data.now) : undefined,
    castFlags: data?.castFlags,
    castability,
    isLoading: query.isLoading,
    error: query.error,
    refresh: query.refetch,
  }
}
