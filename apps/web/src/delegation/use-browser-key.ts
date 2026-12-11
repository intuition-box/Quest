import { useCallback } from "react";

import {
  buildAddKeyUserOp,
  buildRemoveKeyUserOp,
  createBrowserKey,
  isKeyRegistered,
  type BrowserKey,
} from "@intuition-box/core/delegation/browser-key";
import {
  deleteBrowserKey,
  loadBrowserKey,
  saveBrowserKey,
} from "@intuition-box/core/delegation/browser-key-store";
import { deriveVotingAccount } from "@intuition-box/core/delegation/voting-account";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
} from "./use-delegation-env";

/**
 * This browser's key for the connected wallet's voting account (ADR 0028):
 * - `none`: this browser keeps none;
 * - `unregistered`: kept here, not (or no longer) a signer of the account;
 * - `active`: kept here and registered: it signs delegations and the
 *   account's operations with no wallet popup.
 */
export type BrowserKeyState =
  | { kind: "none"; votingAccount: Address }
  | { kind: "unregistered"; votingAccount: Address; key: BrowserKey }
  | { kind: "active"; votingAccount: Address; key: BrowserKey };

export function useBrowserKey() {
  const { wallet, client, ready, runAccountOp, refresh } = useDelegationEnv();

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, "browser-key", wallet ?? null],
    queryFn: async (): Promise<BrowserKeyState> => {
      if (!wallet || !client) throw new Error("Connect a wallet first");
      const votingAccount = (
        await deriveVotingAccount(DELEGATION_CHAIN_ID, wallet)
      ).address;
      const key = await loadBrowserKey(DELEGATION_CHAIN_ID, votingAccount);
      if (!key) return { kind: "none", votingAccount };
      return (await isKeyRegistered(client, votingAccount, key))
        ? { kind: "active", votingAccount, key }
        : { kind: "unregistered", votingAccount, key };
    },
    enabled: !!wallet && !!client && typeof indexedDB !== "undefined",
    ...DELEGATION_QUERY,
  });

  /**
   * Lets this browser sign for the voting account: a new key, kept here,
   * registered by the wallet's own user operation (a signature, then the
   * `handleOps` transaction). A key kept but unregistered is registered again.
   */
  const enable = useCallback(async () => {
    const { wallet: owner, client: c } = await ready();
    const votingAccount = (
      await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)
    ).address;
    const code = await c.getCode({ address: votingAccount });
    if (!code || code === "0x")
      throw new Error("Set up your voting account first.");
    let key = await loadBrowserKey(DELEGATION_CHAIN_ID, votingAccount);
    if (key && (await isKeyRegistered(c, votingAccount, key))) return;
    if (!key) {
      key = await createBrowserKey();
      await saveBrowserKey(DELEGATION_CHAIN_ID, votingAccount, key);
    }
    await runAccountOp(
      await buildAddKeyUserOp(c, {
        chainId: DELEGATION_CHAIN_ID,
        votingAccount,
        key,
      }),
    );
    await refresh();
  }, [ready, runAccountOp, refresh]);

  /**
   * Stops this browser signing: the key removes itself from the voting
   * account (it signs that operation; the wallet sends it), then is deleted
   * here. A key that is not registered is only deleted.
   */
  const remove = useCallback(async () => {
    const { wallet: owner, client: c } = await ready();
    const votingAccount = (
      await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)
    ).address;
    const key = await loadBrowserKey(DELEGATION_CHAIN_ID, votingAccount);
    if (key && (await isKeyRegistered(c, votingAccount, key))) {
      await runAccountOp(
        await buildRemoveKeyUserOp(c, {
          chainId: DELEGATION_CHAIN_ID,
          votingAccount,
          keyId: key.keyId,
        }),
        undefined,
        key,
      );
    }
    await deleteBrowserKey(DELEGATION_CHAIN_ID, votingAccount);
    await refresh();
  }, [ready, runAccountOp, refresh]);

  return {
    state: query.data,
    isLoading: query.isLoading,
    error: query.error,
    /** The key that signs for the voting account in this browser, when registered. */
    activeKey: query.data?.kind === "active" ? query.data.key : null,
    enable,
    remove,
  };
}
