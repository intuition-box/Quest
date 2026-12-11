import { INTUITION } from "@intuition-box/core/intuition/network";

import { ChainEnv } from "./environment";

export const CURRENT_ENV: ChainEnv =
  (import.meta.env.VITE_DEPLOY_ENV as ChainEnv) || "development";

/** Intuition L3 chain id: 13579 (testnet) in dev/staging, 1155 (mainnet) in prod. */
export const DEFAULT_CHAIN_ID = INTUITION.chain.id.toString();

export const DEFAULT_VERIFIER = function (): void {
  throw new Error("verify function must be implemented");
};

// MULTIVAULT CONTRACT ADDRESS (Intuition V2)
export const MULTIVAULT_CONTRACT_ADDRESS = INTUITION.multivault;

/** Native token symbol: tTRUST (testnet) / TRUST (mainnet). */
export const CURRENCY_SYMBOL = INTUITION.currencySymbol;

// NOTE: atom/triple costs, the bonding curve id and the minimum deposit are
// read on-chain at runtime (see `useProtocolConfig()` in `@/intuition/multivault`).

// BLOCK EXPLORER URLS
export const BLOCK_EXPLORER_URL = INTUITION.explorerUrl;

export const IPFS_GATEWAY_URL = "https://ipfs.io/ipfs";
export const GET_VAULT_DETAILS_RESOURCE_ROUTE = "/resources/get-vault-details";

/**
 * Wallets allowed to schedule quests and set rewards (comma-separated
 * addresses in VITE_QUEST_ADMINS, read at build time).
 */
export const QUEST_ADMINS: string[] = (
  (import.meta.env?.VITE_QUEST_ADMINS as string | undefined) ?? ""
)
  .split(",")
  .map((a) => a.trim().toLowerCase())
  .filter((a) => /^0x[0-9a-f]{40}$/.test(a));

/** Community links (same as intuition.box/src/lib/shared.ts). */
export const DISCORD_URL = "https://discord.gg/0xintuition";
export const INTUITION_BOX_URL = "https://intuition.box";
