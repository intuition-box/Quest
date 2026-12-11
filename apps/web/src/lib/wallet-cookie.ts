/** Cookie holding the connected wallet address (set client-side by WalletCookieSync). */
export const WALLET_COOKIE = "bp-wallet";

/** Browser-only helpers (no-ops on the server). */
export const readWalletCookie = (): string | null => {
  if (typeof document === "undefined") return null;
  return (
    document.cookie
      .split("; ")
      .find((c) => c.startsWith(`${WALLET_COOKIE}=`))
      ?.split("=")[1] || null
  );
};

export const writeWalletCookie = (address: string | null) => {
  if (typeof document === "undefined") return;
  document.cookie = address
    ? `${WALLET_COOKIE}=${address}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`
    : `${WALLET_COOKIE}=; path=/; max-age=0; samesite=lax`;
};
