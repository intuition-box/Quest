import { defineChain, type Address } from 'viem'

/**
 * Intuition V2 network configuration (Intuition L3).
 * Source of truth: intuition skill `reference/network-config.md`.
 *
 * development / staging → testnet, production → mainnet.
 */

export const intuitionMainnet = defineChain({
  id: 1155,
  name: 'Intuition',
  nativeCurrency: { decimals: 18, name: 'Intuition', symbol: 'TRUST' },
  rpcUrls: { default: { http: ['https://rpc.intuition.systems/http'] } },
  blockExplorers: {
    default: {
      name: 'Intuition Explorer',
      url: 'https://explorer.intuition.systems',
    },
  },
})

export const intuitionTestnet = defineChain({
  id: 13579,
  name: 'Intuition Testnet',
  nativeCurrency: { decimals: 18, name: 'Test Trust', symbol: 'tTRUST' },
  rpcUrls: {
    default: { http: ['https://testnet.rpc.intuition.systems/http'] },
  },
  blockExplorers: {
    default: {
      name: 'Intuition Testnet Explorer',
      url: 'https://testnet.explorer.intuition.systems',
    },
  },
  testnet: true,
})

export type IntuitionNetwork = {
  key: 'testnet' | 'mainnet'
  chain: typeof intuitionMainnet | typeof intuitionTestnet
  graphqlUrl: string
  graphqlWsUrl: string
  multivault: Address
  explorerUrl: string
  currencySymbol: string
}

export const INTUITION_NETWORKS: Record<'testnet' | 'mainnet', IntuitionNetwork> =
  {
    testnet: {
      key: 'testnet',
      chain: intuitionTestnet,
      graphqlUrl: 'https://testnet.intuition.sh/v1/graphql',
      graphqlWsUrl: 'wss://testnet.intuition.sh/v1/graphql',
      // indexed by testnet.intuition.sh; supports approvals and depositBatch (ADR 0003)
      multivault: '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91',
      explorerUrl: 'https://testnet.explorer.intuition.systems',
      currencySymbol: 'tTRUST',
    },
    mainnet: {
      key: 'mainnet',
      chain: intuitionMainnet,
      graphqlUrl: 'https://mainnet.intuition.sh/v1/graphql',
      graphqlWsUrl: 'wss://mainnet.intuition.sh/v1/graphql',
      multivault: '0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e',
      explorerUrl: 'https://explorer.intuition.systems',
      currencySymbol: 'TRUST',
    },
  }

// Read directly (not via app/consts) to avoid an import cycle.
const deployEnv =
  (import.meta.env?.VITE_DEPLOY_ENV as string | undefined) || 'development'

/** The Intuition network this build talks to. */
export const INTUITION: IntuitionNetwork =
  deployEnv === 'production'
    ? INTUITION_NETWORKS.mainnet
    : INTUITION_NETWORKS.testnet
