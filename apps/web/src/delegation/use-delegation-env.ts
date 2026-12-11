import { useCallback, useMemo } from "react";

import {
  accountOpOutcome,
  accountUserOpHash,
  buildHandleOpsCall,
  signAccountUserOp,
} from "@intuition-box/core/delegation/account-operation";
import type { ManagerLinkReader } from "@intuition-box/core/delegation/active-manager";
import {
  signAccountUserOpWithKey,
  type BrowserKey,
} from "@intuition-box/core/delegation/browser-key";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import type { ManagerKey } from "@intuition-box/core/delegation/manager-key";
import { indexedDbKeyStorage } from "@intuition-box/core/delegation/manager-key-store";
import { keptLinkReader } from "@intuition-box/core/delegation/manager-link-store";
import { resolveDelegatesTo } from "@intuition-box/core/delegation/publication";
import {
  managerLinkReader,
  type PublishedContext,
} from "@intuition-box/core/delegation/published-delegations";
import {
  delegationClient,
  managerKeySubmitter,
} from "@intuition-box/core/delegation/rpc-client";
import type { Submitter } from "@intuition-box/core/delegation/user-operation";
import { preflightCall } from "@intuition-box/core/delegation/vote";
import type { WalletCall } from "@intuition-box/core/delegation/voting-account";
import { walletFailure } from "@intuition-box/core/delegation/wallet-errors";
import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import { INTUITION } from "@intuition-box/core/intuition/network";
import type { GraphqlRequest } from "@intuition-box/core/quests/schedule";
import { useQueryClient } from "@tanstack/react-query";
import type { Hex, PublicClient, TransactionReceipt } from "viem";
import type { UserOperation } from "viem/account-abstraction";
import { useAccount, useConfig } from "wagmi";
import { getWalletClient } from "wagmi/actions";

import { useMultivault } from "@/intuition/multivault";

/**
 * What every delegation hook shares (spec/plan/quest-delegation.md, ADRs
 * 0012-0015): the connected wallet, a client for the Intuition chain, the
 * chain's `QuestVoteEnforcer` deployment, and the two ways the wallet writes:
 * a plain transaction, simulated first, and its voting account's user
 * operation, signed and sent through `handleOps` by the wallet itself.
 */

export const DELEGATION_CHAIN_ID = INTUITION.chain.id;

/** Every delegation query sits under this key: one invalidation refreshes them all after a write. */
export const DELEGATION_KEY = ["delegation", DELEGATION_CHAIN_ID] as const;

/**
 * Every delegation query's freshness: the RPC limits requests, so a failed
 * read is retried once, a read stays fresh for 30 s, and focusing the window
 * does not refetch; a write refetches through `refresh`.
 */
export const DELEGATION_QUERY = {
  retry: 1,
  staleTime: 30_000,
  refetchOnWindowFocus: false,
} as const;

/** The app's indexer request, typed as the delegation services take it. */
export const indexerRequest: GraphqlRequest = (query, variables) =>
  gqlRequest(query, variables);

/** Rethrows a wallet failure under its real cause (4100, wrong network). */
const named = (error: unknown): never => {
  const cause = walletFailure(error, INTUITION.chain);
  throw cause ? new Error(cause) : error;
};

/** Progress of one transaction: its wallet popup is about to open, then it was broadcast. */
export type TxProgress = {
  prompt?: () => void;
  submitted?: (hash: Hex) => void;
};

/** The context of the published-delegation reads, once the `delegates to` predicate is resolved. */
export type Published =
  | { kind: "found"; ctx: PublishedContext }
  | { kind: "predicate-missing"; label: string };

export function useDelegationEnv() {
  const { address: wallet } = useAccount();
  // one batched client for every delegation read (rpc-client.ts), not wagmi's unbatched transport
  const client: PublicClient | undefined = useMemo(
    () => delegationClient(),
    [],
  );
  const wagmiConfig = useConfig();
  const { requireAccount } = useMultivault();
  const queryClient = useQueryClient();
  const deployment = useMemo(
    () => loadQuestVoteEnforcer(DELEGATION_CHAIN_ID, INTUITION.multivault),
    [],
  );
  /** Where log scans start: the enforcer's deployment block; null where it is not deployed. */
  const scanFrom =
    deployment.kind === "deployed" ? deployment.deployBlock : null;
  /** Where this browser keeps its delegation account key and its signed manager link (ADRs 0032, 0071). */
  const keys = useMemo(() => indexedDbKeyStorage(), []);

  /** The reads of what was published on the graph, or why there are none. */
  const published = useCallback(async (): Promise<Published> => {
    if (!client) throw new Error(`No connection to ${INTUITION.chain.name}`);
    if (deployment.kind !== "deployed")
      throw new Error("QuestVoteEnforcer is not deployed on this network");
    const predicate = await resolveDelegatesTo(indexerRequest);
    if (predicate.kind === "predicate-missing") return predicate;
    return {
      kind: "found",
      ctx: {
        gql: indexerRequest,
        client,
        config: deployment.config,
        predicateId: predicate.predicateId,
        publisher: deployment.publisher,
        managerPredicateId: deployment.predicates.hasDelegationManagerId,
      },
    };
  }, [client, deployment]);

  /**
   * A wallet's manager links as `activeManager` reads them: those published
   * under `has delegation manager` (ADR 0053), plus the one this browser keeps
   * until the indexer serves it (ADR 0071).
   */
  const managerLinks = useCallback(async (): Promise<ManagerLinkReader> => {
    const reads = await published();
    const indexed: ManagerLinkReader =
      reads.kind === "found"
        ? managerLinkReader(reads.ctx)
        : { managerLinksOf: async () => [] };
    return keptLinkReader(indexed, {
      chainId: DELEGATION_CHAIN_ID,
      storage: keys,
    });
  }, [published, keys]);

  /**
   * Re-authorizes the site and moves the wallet to the Intuition chain, as
   * every other write of the app does, then takes the wallet client for that
   * chain: read after the switch, never from a render before it.
   */
  const ready = useCallback(async () => {
    if (!wallet || !client) throw new Error("Connect a wallet first");
    await requireAccount().catch(named);
    const walletClient = await getWalletClient(wagmiConfig, {
      chainId: DELEGATION_CHAIN_ID,
      account: wallet,
    }).catch(named);
    return { wallet, client, walletClient };
  }, [wallet, client, wagmiConfig, requireAccount]);

  /** Simulates the call from the wallet, sends it and waits; a revert carries its reason. */
  const send = useCallback(
    async (
      call: WalletCall & { gas?: bigint },
      /** Progress: the wallet popup is about to open, then the transaction was broadcast. */
      on?: TxProgress,
    ): Promise<{ hash: Hex; receipt: TransactionReceipt }> => {
      const { wallet: from, client: c, walletClient } = await ready();
      const check = await preflightCall(c, from, call);
      if (!check.ok) throw new Error(check.message);
      on?.prompt?.();
      const hash = await walletClient
        .sendTransaction({
          account: walletClient.account,
          chain: INTUITION.chain,
          to: call.to,
          data: call.data,
          value: call.value,
          gas: call.gas,
        })
        .catch(named);
      on?.submitted?.(hash);
      const receipt = await c.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success")
        throw new Error(`Transaction reverted: ${hash}`);
      return { hash, receipt };
    },
    [ready],
  );

  /**
   * Runs the voting account's own operation (ADR 0012): the wallet signs it,
   * then sends `handleOps` as its own transaction. The outer transaction
   * succeeds even when the account's call reverts, so the outcome is read
   * from the EntryPoint's events.
   */
  const runAccountOp = useCallback(
    async (
      userOperation: UserOperation<"0.7">,
      /** Progress: the signature popup, then the `handleOps` transaction's. */
      on?: { signature?: () => void } & TxProgress,
      /** This browser's key signs instead of the wallet: no signature popup (ADR 0028). */
      key?: BrowserKey | null,
    ): Promise<Hex> => {
      const { wallet: beneficiary, client: c, walletClient } = await ready();
      let signed: UserOperation<"0.7">;
      if (key) {
        signed = await signAccountUserOpWithKey(c, key, userOperation);
      } else {
        on?.signature?.();
        signed = await signAccountUserOp(walletClient, {
          chainId: DELEGATION_CHAIN_ID,
          userOperation,
        }).catch(named);
      }
      const { hash, receipt } = await send(
        buildHandleOpsCall({ userOperation: signed, beneficiary }),
        on,
      );
      const outcome = accountOpOutcome(
        receipt.logs,
        accountUserOpHash(DELEGATION_CHAIN_ID, signed),
      );
      if (!outcome.ok) throw new Error(outcome.message);
      return hash;
    },
    [ready, send],
  );

  /** The wallet as `handleOps` sender: each operation it submits is one transaction popup. */
  const walletSubmitter = useCallback(
    async (on?: TxProgress): Promise<Submitter> => {
      const { wallet: from } = await ready();
      return { address: from, send: (call) => send(call, on) };
    },
    [ready, send],
  );

  /** This browser's key as `handleOps` sender: no popup, its float pays the gas. */
  const keySubmitter = useCallback(
    (key: Pick<ManagerKey, "privateKey">): Submitter =>
      managerKeySubmitter(key),
    [],
  );

  /** Refetches every delegation read after a write. */
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: DELEGATION_KEY }),
    [queryClient],
  );

  return {
    wallet,
    client,
    deployment,
    scanFrom,
    keys,
    published,
    managerLinks,
    ready,
    send,
    runAccountOp,
    walletSubmitter,
    keySubmitter,
    refresh,
  };
}
