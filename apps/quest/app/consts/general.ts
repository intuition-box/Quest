import { ChainEnv } from '@lib/utils/environment'
import { INTUITION } from '@lib/intuition/network'

export const CURRENT_ENV: ChainEnv =
  (import.meta.env.VITE_DEPLOY_ENV as ChainEnv) || 'development'

/** Intuition L3 chain id: 13579 (testnet) in dev/staging, 1155 (mainnet) in prod. */
export const DEFAULT_CHAIN_ID = INTUITION.chain.id.toString()

export const DEFAULT_VERIFIER = function (): void {
  throw new Error('verify function must be implemented')
}

// MULTIVAULT CONTRACT ADDRESS (Intuition V2)
export const MULTIVAULT_CONTRACT_ADDRESS = INTUITION.multivault

/** Native token symbol: tTRUST (testnet) / TRUST (mainnet). */
export const CURRENCY_SYMBOL = INTUITION.currencySymbol

// NOTE: atom/triple costs, the bonding curve id and the minimum deposit are
// read on-chain at runtime — see `useProtocolConfig()` in @lib/intuition.

// BLOCK EXPLORER URLS
export const BLOCK_EXPLORER_URL = INTUITION.explorerUrl

export const IPFS_GATEWAY_URL = 'https://ipfs.io/ipfs'
export const GET_VAULT_DETAILS_RESOURCE_ROUTE = '/resources/get-vault-details'

// QUEST ONTOLOGY — atoms resolved by label at runtime (never hard-code V2 term ids)
/**
 * The one predicate of the ontology:
 *  - (entry, "best of", quest)                  an entry to a quest
 *  - (quest, "best of", "Intuition.box Quest")  a quest (proposal)
 * Staking FOR / AGAINST a "best of" triple is voting for / against it.
 */
export const BEST_OF = 'best of'
/** Object of every quest claim. */
export const QUEST_COLLECTION = 'Intuition.box Quest'

/** Schedule and reward predicates; only admin-created triples count. */
export const META = {
  startsOn: 'starts_on',
  endsOn: 'ends_on',
  reward: 'total cash prize',
} as const

/**
 * Membership: (account, "is member of", "intuition.box"). A member counts only
 * when a quest admin holds a FOR stake on that claim. Both wordings in use on
 * the graph are accepted.
 */
export const MEMBER_PREDICATES = ['is member of', 'is a member of']
export const MEMBER_ORGS = ['intuition.box', 'Intuition Box']

/** One quest every week. */
export const QUEST_DURATION_DAYS = 7
/** $250 per quest; the top 3 entries share it by member votes (standings.ts). */
export const DEFAULT_REWARD = { amount: 250, ticker: 'USDC' }

/**
 * Wallets allowed to schedule quests and set rewards (comma-separated
 * addresses in VITE_QUEST_ADMINS, read at build time).
 */
export const QUEST_ADMINS: string[] = (
  (import.meta.env?.VITE_QUEST_ADMINS as string | undefined) ?? ''
)
  .split(',')
  .map((a) => a.trim().toLowerCase())
  .filter((a) => /^0x[0-9a-f]{40}$/.test(a))

/** Community links (same as intuition.box/src/lib/shared.ts). */
export const DISCORD_URL = 'https://discord.gg/0xintuition'
export const INTUITION_BOX_URL = 'https://intuition.box'
