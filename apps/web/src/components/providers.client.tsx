import '@rainbow-me/rainbowkit/styles.css'

import { wagmiConfig } from '@/lib/wagmi'
import { darkTheme, RainbowKitProvider } from '@rainbow-me/rainbowkit'
import {
  HydrationBoundary,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { WagmiProvider } from 'wagmi'

import { WalletCookieSync } from './wallet-cookie-sync.client'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Disable automatic refetching on window focus for SSR
      refetchOnWindowFocus: false,
    },
  },
})

export default function Providers({
  children,
  dehydratedState,
}: {
  children: React.ReactNode
  dehydratedState?: unknown
}) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <HydrationBoundary state={dehydratedState}>
          <RainbowKitProvider theme={darkTheme()} modalSize="compact">
            <WalletCookieSync />
            {children}
          </RainbowKitProvider>
        </HydrationBoundary>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
