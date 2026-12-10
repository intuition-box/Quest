import { useMemo } from "react";
import { useRevalidator } from "react-router";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useAccount, useDisconnect } from "wagmi";

import { writeWalletCookie } from "./wallet-cookie";

/**
 * Wallet-based auth state, replacing the subset of `usePrivy()` the app used.
 * "Authenticated" simply means a wallet is connected. `user` keeps Privy's
 * `{ wallet: { address } }` shape so existing consumers keep working.
 */
export function useAuth() {
  const { address, status } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { disconnect } = useDisconnect();
  const { revalidate } = useRevalidator();

  const user = useMemo(
    () => (address ? { id: address, wallet: { address } } : null),
    [address],
  );

  return {
    ready: status !== "connecting" && status !== "reconnecting",
    authenticated: status === "connected" && !!address,
    address,
    user,
    login: () => openConnectModal?.(),
    // Explicit logout: clear the server-side wallet hint right away (the
    // automatic sync waits out a grace period to survive page-load reconnects).
    logout: () => {
      disconnect();
      writeWalletCookie(null);
      void revalidate();
    },
  };
}
