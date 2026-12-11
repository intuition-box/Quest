import "@rainbow-me/rainbowkit/styles.css";
import { useState, type ReactNode } from "react";

import {
  darkTheme,
  lightTheme,
  RainbowKitProvider,
} from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, type Config, type State } from "wagmi";

import { createWagmiConfig } from "@/lib/wagmi";
import type { SavedWalletState } from "@/lib/wallet-state.server";

import { WalletCookieSync } from "./wallet-cookie-sync";

// The browser keeps one wallet setup and one query cache for the whole visit.
// The server makes new ones for every request, so one visitor's wallet and
// data never reach another.
let browserConfig: Config | undefined;
let browserQueryClient: QueryClient | undefined;

const isServer = typeof window === "undefined";

function getWagmiConfig(walletConnectProjectId: string | undefined) {
  if (isServer) return createWagmiConfig(walletConnectProjectId);
  return (browserConfig ??= createWagmiConfig(walletConnectProjectId));
}

function getQueryClient() {
  const make = () =>
    new QueryClient({
      defaultOptions: { queries: { refetchOnWindowFocus: false } },
    });
  if (isServer) return make();
  return (browserQueryClient ??= make());
}

export interface ProvidersProps {
  children: ReactNode;
  /** Public by design: WalletConnect's relay sees it in every connection. */
  walletConnectProjectId: string | undefined;
  /** The wallet wagmi's cookie holds, so the server renders the wallet the browser restores. */
  walletState: SavedWalletState | undefined;
}

/** The wallet modal follows the system's light or dark, as the app does, in the brand's color. */
const WALLET_ACCENT = {
  accentColor: "var(--primary)",
  accentColorForeground: "var(--color-white)",
};
const WALLET_THEME = {
  lightMode: lightTheme(WALLET_ACCENT),
  darkMode: darkTheme(WALLET_ACCENT),
};

export function Providers({
  children,
  walletConnectProjectId,
  walletState,
}: ProvidersProps) {
  const [config] = useState(() => getWagmiConfig(walletConnectProjectId));
  // Cast: wagmi starts from the part of its State it saves, and its own
  // cookieToInitialState types that part as a State the same way.
  const [initialState] = useState(
    () => walletState as unknown as State | undefined,
  );
  const [queryClient] = useState(getQueryClient);

  return (
    <WagmiProvider config={config} initialState={initialState}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={WALLET_THEME} modalSize="compact">
          <WalletCookieSync />
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
