import {
  INTUITION_NETWORKS,
  type IntuitionNetwork,
} from "@intuition-box/core/intuition/network";
import type { Address } from "viem";

import logger from "./logger";

/**
 * Chain config per deploy environment, on Intuition V2 (Intuition L3).
 * development / staging → testnet, production → mainnet.
 */
export type ChainConfig = {
  chainId: number;
  name: string;
  rpcUrl: string;
  contractAddress: Address;
  network: IntuitionNetwork;
};

export type ChainEnv = "development" | "staging" | "production";

export const DEFAULT_CHAIN_ENV = "development";

const toChainConfig = (network: IntuitionNetwork): ChainConfig => ({
  chainId: network.chain.id,
  name: network.chain.name,
  rpcUrl: network.chain.rpcUrls.default.http[0],
  contractAddress: network.multivault,
  network,
});

export const getChainEnvConfig = (env: string): ChainConfig => {
  const chainOptions: Record<ChainEnv, ChainConfig> = {
    development: toChainConfig(INTUITION_NETWORKS.testnet),
    staging: toChainConfig(INTUITION_NETWORKS.testnet),
    production: toChainConfig(INTUITION_NETWORKS.mainnet),
  };

  if (!env) {
    console.error(
      `No chain environment specified. Defaulting to ${DEFAULT_CHAIN_ENV}.`,
    );
    return chainOptions[DEFAULT_CHAIN_ENV];
  }
  if (!(env in chainOptions)) {
    logger(`No config for provided environment: ${env}.`);
    return chainOptions[DEFAULT_CHAIN_ENV];
  }
  return chainOptions[env as ChainEnv];
};
