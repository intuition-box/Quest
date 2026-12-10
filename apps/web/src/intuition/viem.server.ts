import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { createPublicClient, getContract, http, type PublicClient } from "viem";
import { mainnet } from "viem/chains";

/** Public client on the Intuition L3 (testnet in dev, mainnet in prod). */
export const publicClient: PublicClient = createPublicClient({
  batch: {
    multicall: true,
  },
  chain: INTUITION.chain,
  transport: http(),
}) as PublicClient;

/**
 * Ethereum mainnet client — only for ENS lookups and the Chainlink ETH price
 * feed. Falls back to viem's default public RPC when no Alchemy URL is set.
 */
export const mainnetClient = createPublicClient({
  batch: {
    multicall: true,
  },
  chain: mainnet,
  transport: http(process.env.ALCHEMY_MAINNET_RPC_URL || undefined),
});

/** Intuition V2 MultiVault bound to the server client. */
export const getMultivaultContract = getContract({
  address: INTUITION.multivault,
  abi: multivaultV2Abi,
  client: {
    public: publicClient,
  },
});

export const multiVaultContract = {
  address: INTUITION.multivault,
  abi: multivaultV2Abi,
} as const;

export const getEnsName = async (address: `0x${string}`) => {
  return await mainnetClient.getEnsName({ address });
};
