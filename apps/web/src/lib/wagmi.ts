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
import { Config, createConfig, http } from 'wagmi'

const readEnv = <K extends keyof Window['ENV']>(key: K) =>
  typeof window !== 'undefined'
    ? window.ENV?.[key]
    : (process.env[key as string] as Window['ENV'][K])

const walletConnectProjectId = readEnv('WALLETCONNECT_PROJECT_ID')

// WalletConnect-based wallets need a project ID; without one, offer only
// browser-injected wallets so the modal still works locally.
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

// Intuition L3 only (V2). The active network (testnet in dev, mainnet in
// prod) is listed first so RainbowKit / wagmi treat it as the default.
const chains =
  INTUITION.key === 'mainnet'
    ? ([intuitionMainnet, intuitionTestnet] as const)
    : ([intuitionTestnet, intuitionMainnet] as const)

export const wagmiConfig: Config = createConfig({
  connectors,
  chains,
  ssr: true,
  transports: {
    [intuitionMainnet.id]: http(),
    [intuitionTestnet.id]: http(),
  },
})
