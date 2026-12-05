import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Icon,
  IconName,
} from '@0xintuition/buildproof_ui'

import { useAuth } from '@lib/hooks/useAuth'
import { ConnectButton } from '@rainbow-me/rainbowkit'
import { useNavigate } from '@remix-run/react'

/** `compact`: smaller variant for the mobile top bar. */
export function AuthButton({ compact = false }: { compact?: boolean }) {
  const { logout } = useAuth()
  const navigate = useNavigate()

  return (
    <ConnectButton.Custom>
      {({
        account,
        chain,
        openConnectModal,
        openChainModal,
        mounted,
      }) => {
        if (!mounted) return null

        if (!account || !chain) {
          return (
            <Button
              onClick={openConnectModal}
              variant="primary"
              size={compact ? 'sm' : 'md'}
              className="rounded-full whitespace-nowrap"
            >
              {compact ? 'Connect' : 'Connect Wallet'}
            </Button>
          )
        }

        if (chain.unsupported) {
          return (
            <Button
              onClick={openChainModal}
              variant="destructive"
              size={compact ? 'sm' : 'md'}
              className="rounded-full whitespace-nowrap"
            >
              Wrong network
            </Button>
          )
        }

        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="primary"
                size={compact ? 'sm' : 'md'}
                className="rounded-full gap-2 whitespace-nowrap"
              >
                <Icon name={IconName.wallet} className="h-4 w-4" />
                {account.ensName ?? account.displayName}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 mt-2 rounded-lg">
              <DropdownMenuItem
                onClick={() => navigate('/app/profile')}
                className="gap-2"
              >
                <Icon name={IconName.personCircle} className="h-4 w-4" />
                Profile
              </DropdownMenuItem>
              <DropdownMenuItem onClick={openChainModal} className="gap-2">
                <Icon name={IconName.chainLink} className="h-4 w-4" />
                {chain.name ?? 'Switch network'}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={logout} className="gap-2">
                <Icon name={IconName.arrowBoxLeft} className="h-4 w-4" />
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }}
    </ConnectButton.Custom>
  )
}
