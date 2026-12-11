import { useEffect, useRef } from "react";
import { useRevalidator } from "react-router";

import { useAccount, useAccountEffect, useConfig } from "wagmi";

import { readWalletCookie, writeWalletCookie } from "@/lib/wallet-cookie";

/**
 * Grace period before a non-explicit disconnect clears the cookie (ADR 0101).
 * With a wallet that takes ~1.5s to answer, wagmi's reconnect fails on a full
 * page load and reports a disconnect ~1s in, then the wallet connects back.
 * Clearing on that made the loaders redirect to /login and bounced the user
 * back to /app. A reconnect inside this window cancels the clear. wagmi's own
 * cookie has no such window, which is why the loaders don't read it.
 */
const DISCONNECT_GRACE_MS = 5000;

/**
 * Mirrors the connected wallet address into a cookie so server loaders can
 * read it (see `lib/auth.server.ts`), and revalidates loaders when it changes.
 *  - connect / account switch → set immediately
 *  - Disconnect button (useAuth().logout) → cleared immediately there
 *  - any other disconnect, or no remembered wallet → cleared only if the
 *    wallet is still not connected after DISCONNECT_GRACE_MS
 */
export function WalletCookieSync() {
  const { address, status } = useAccount();
  const config = useConfig();
  const { revalidate } = useRevalidator();
  const pendingClear = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef(status);
  // read by the pending clear's timer: the status when it fires
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const cancelPendingClear = () => {
    if (pendingClear.current) clearTimeout(pendingClear.current);
    pendingClear.current = null;
  };

  const scheduleClear = () => {
    cancelPendingClear();
    pendingClear.current = setTimeout(() => {
      pendingClear.current = null;
      if (statusRef.current === "connected") return;
      if (readWalletCookie() === null) return;
      writeWalletCookie(null);
      void revalidate();
    }, DISCONNECT_GRACE_MS);
  };

  // connect + account switch
  useEffect(() => {
    if (status !== "connected" || !address) return;
    cancelPendingClear();
    const next = address.toLowerCase();
    if (readWalletCookie() === next) return;
    writeWalletCookie(next);
    void revalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, address]);

  useAccountEffect({ onDisconnect: scheduleClear });

  // nothing remembered in this browser → nothing will reconnect
  useEffect(() => {
    Promise.resolve(config.storage?.getItem("recentConnectorId"))
      .then((recent) => {
        if (!recent && statusRef.current !== "connected") scheduleClear();
      })
      .catch(() => {});
    return cancelPendingClear;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
