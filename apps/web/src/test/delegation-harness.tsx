import type { ReactNode } from "react";

import {
  fakeClient,
  fakeGql,
  memoryKeyStorage,
  net,
  record,
  walletClientFor,
  type Sent,
} from "@intuition-box/core/test/fake-network";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * Module mocks and a react-query wrapper for the hook tests, on top of the fake network in
 * `fake-network.ts`. Each test file mocks its modules with these objects and sets `net` per test.
 */

/** Module mocks, used as `vi.mock('wagmi', async () => (await import('…/delegation-harness')).wagmiMock)`. */
export const wagmiMock = {
  useAccount: () => ({ address: net.wallet }),
  usePublicClient: () => fakeClient,
  useConfig: () => ({}),
};
export const wagmiActionsMock = {
  getWalletClient: async () => walletClientFor(net.signer),
};
export const multivaultMock = {
  useMultivault: () => ({ requireAccount: async () => net.wallet }),
  DEFAULT_SLIPPAGE_BPS: 100n,
};
/** The delegation client: the fake chain. */
export const rpcClientMock = {
  delegationClient: () => fakeClient,
  MULTICALL3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  /** The browser key as sender: records what it sends, as the wallet does. */
  managerKeySubmitter: (key: { privateKey: Hex }) => ({
    address: privateKeyToAccount(key.privateKey).address,
    send: async (tx: Sent) => {
      const hash = record(
        tx,
        "key",
        privateKeyToAccount(key.privateKey).address,
      );
      return { hash, receipt: { status: "success", logs: net.txLogs[hash] } };
    },
  }),
};
export const keyStoreMock = async (
  actual: () => Promise<Record<string, unknown>>,
) => ({
  ...(await actual()),
  indexedDbKeyStorage: memoryKeyStorage,
});
export const graphqlMock = {
  gqlRequest: (query: string, variables: Record<string, unknown>) =>
    fakeGql(query, variables),
};
export const indexerMock = { refreshAfterTx: async () => {} };
export const ipfsMock = {
  hashDataToIPFS: async (thing: unknown) => {
    net.pinned.push(thing);
    return { value: thing, ipfsHash: "ipfs://bafkreidelegation" };
  },
};

/** A fresh react-query cache, no retries by default: a failed read shows at once. */
export const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** The provider of `client`, for `renderHook`. */
export function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

/** A fresh react-query cache per test. */
export const wrapper = () => wrapperFor(newQueryClient());
