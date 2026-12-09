import { connectorsForWallets } from '@rainbow-me/rainbowkit'
import {
  coinbaseWallet,
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  rainbowWallet,
  walletConnectWallet,
} from '@rainbow-me/rainbowkit/wallets'
import {
  INTUITION,
  intuitionMainnet,
  intuitionTestnet,
} from '@intuition-box/core/intuition/network'
import {
  cookieStorage,
  createConfig,
  createStorage,
  http,
  type Config,
} from 'wagmi'

/** How long the browser remembers the connected wallet, as the wallet cookie does. */
const REMEMBER_SECONDS = 60 * 60 * 24 * 30

/**
 * wagmi's state in a cookie, so the server renders the wallet the browser is
 * about to restore. wagmi's own cookie storage writes a session cookie, which
 * a browser restart would drop.
 */
const walletStateCookie = {
  ...cookieStorage,
  setItem(key: string, value: string) {
    if (typeof window === 'undefined') return
    document.cookie = `${key}=${value}; path=/; max-age=${REMEMBER_SECONDS}; samesite=lax`
  },
}

// Intuition L3 only (V2). The active network (testnet in dev, mainnet in
// prod) is listed first so RainbowKit / wagmi treat it as the default.
const chains =
  INTUITION.key === 'mainnet'
    ? ([intuitionMainnet, intuitionTestnet] as const)
    : ([intuitionTestnet, intuitionMainnet] as const)

/**
 * The wallet setup. The server builds one per request and the browser one per
 * visit, from the same WalletConnect project ID, so both render the same
 * wallets. Without an ID, only browser-injected wallets are offered, so the
 * modal still works locally.
 */
export function createWagmiConfig(walletConnectProjectId?: string): Config {
  const wallets = walletConnectProjectId
    ? [
        injectedWallet,
        metaMaskWallet,
        coinbaseWallet,
        rabbyWallet,
        rainbowWallet,
        walletConnectWallet,
      ]
    : [injectedWallet, coinbaseWallet, rabbyWallet]

  const connectors = connectorsForWallets(
    [{ groupName: 'Wallets', wallets }],
    {
      appName: 'Intuition.box Quest',
      projectId: walletConnectProjectId || 'intuition-box-quest-local',
    },
  )

  return createConfig({
    connectors,
    chains,
    ssr: true,
    storage: createStorage({ storage: walletStateCookie }),
    transports: {
      [intuitionMainnet.id]: http(),
      [intuitionTestnet.id]: http(),
    },
  })
}
