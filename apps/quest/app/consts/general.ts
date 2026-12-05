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

// SPECIAL ATOMS — resolved by label at runtime (never hard-code V2 term ids)
export const TAG_PREDICATE_LABEL = 'has tag'
/**
 * Tag that marks an atom as an Intuition.box quest: (quest, "has tag", QUEST_TAG).
 * BuildProof hackathons used "BuildProof test"; quests get their own tag so this
 * app lists only quests.
 */
export const QUEST_TAG = 'Intuition.box Quest'
/**
 * Predicate of a quest submission claim: (Submission, "best entry", Quest).
 * The vote page lists every triple with this predicate whose object is the quest;
 * staking FOR / AGAINST a triple is voting for / against that submission.
 */
export const SUBMISSION_PREDICATE_LABEL = 'best entry'

/** Community links (same as intuition.box/src/lib/shared.ts). */
export const DISCORD_URL = 'https://discord.gg/0xintuition'
export const INTUITION_BOX_URL = 'https://intuition.box'
