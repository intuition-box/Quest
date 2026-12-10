import {
  createPublicClient,
  http,
  type Address,
  type Chain,
  type PublicClient,
} from "viem";

import { INTUITION } from "../intuition/network";
import { keyAccount, type ManagerKey } from "./manager-key";
import { keySubmitter, type Submitter } from "./user-operation";

/**
 * The one client every delegation read goes through. The Intuition RPC
 * limits requests per client (429, `-31002 Bandwidth limit exceeded`), and a
 * profile load verifies many published chains at once: concurrent contract
 * reads are folded into one Multicall3 call, other requests into one JSON-RPC
 * batch, and a refused request is retried twice with backoff.
 */

/** Multicall3 at its canonical address: verified on the 13579 explorer, code read on 1155. */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

/** How long a batch waits for more requests: the reads of one render land in one batch. */
const BATCH_WAIT_MS = 16;
const RETRIES = 2;

/** A batched public client for `chain`; `url` and `fetchFn` default to the chain's RPC and the global fetch. */
export function createDelegationClient(
  chain: Chain,
  {
    url = chain.rpcUrls.default.http[0],
    fetchFn,
  }: { url?: string; fetchFn?: typeof fetch } = {},
): PublicClient {
  return createPublicClient({
    chain: {
      ...chain,
      contracts: { ...chain.contracts, multicall3: { address: MULTICALL3 } },
    },
    transport: http(url, {
      batch: { wait: BATCH_WAIT_MS },
      retryCount: RETRIES,
      ...(fetchFn ? { fetchFn } : {}),
    }),
    batch: { multicall: { wait: BATCH_WAIT_MS } },
  });
}

let shared: PublicClient | undefined;

/** The app's delegation client on the active Intuition chain, created once. */
export function delegationClient(): PublicClient {
  shared ??= createDelegationClient(INTUITION.chain);
  return shared;
}

/**
 * The browser key as `handleOps` sender (spec/plan/delegation-manager.md
 * "Accounts"): it signs and sends its own transactions on the active
 * Intuition chain and pays their gas from its float; no wallet popup.
 */
export function managerKeySubmitter(
  key: Pick<ManagerKey, "privateKey">,
): Submitter {
  return keySubmitter(
    keyAccount(key),
    INTUITION.chain,
    http(INTUITION.chain.rpcUrls.default.http[0], { retryCount: RETRIES }),
  );
}
