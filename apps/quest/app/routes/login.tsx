import { useEffect } from 'react'

import { Text } from '@0xintuition/buildproof_ui'

import { useAuth } from '@lib/hooks/useAuth'
import { ConnectButton } from '@rainbow-me/rainbowkit'
import { Link, useNavigate, useSearchParams } from '@remix-run/react'
import { Logomark } from '@components/brand'
import { DISCORD_URL } from '@consts/general'
import { PATHS } from 'app/config/paths'

function safeRedirect(target: string | null) {
  // Only allow same-origin relative paths.
  return target && target.startsWith('/') && !target.startsWith('//')
    ? target
    : PATHS.APP
}

export default function Login() {
  const { authenticated } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const redirectTo = safeRedirect(searchParams.get('redirectTo'))

  useEffect(() => {
    if (authenticated) {
      // Give WalletCookieSync a tick to write the cookie before loaders run.
      const t = setTimeout(() => navigate(redirectTo, { replace: true }), 50)
      return () => clearTimeout(t)
    }
  }, [authenticated, navigate, redirectTo])

  return (
    <div>
      <div className="flex flex-col justify-between h-screen w-full p-8">
        {/* spacer: keeps the sign-in block vertically centred */}
        <div aria-hidden />
        <div className="flex flex-col items-center text-center">
          <Logomark size={40} className="mb-6 text-white" />
          <Text variant="heading4" weight="semibold" className="mb-4">
            Sign in to Intuition.box Quest
          </Text>
          <Text variant="body" className="text-secondary-foreground/60 mb-10">
            Connect your wallet to submit entries and vote.
          </Text>
          <ConnectButton showBalance={false} />
        </div>
        <div className="flex items-center justify-center max-sm:flex-col max-sm:gap-2 max-sm:items-center max-sm:text-center gap-1">
          <Text variant="body" className="text-secondary-foreground/60">
            Have a question or need help?
          </Text>
          <Link
            to={DISCORD_URL}
            target="_blank"
            rel="noreferrer"
            className="text-base text-foreground/70 hover:text-foreground/90"
          >
            Ask on Discord
          </Link>
        </div>
      </div>
    </div>
  )
}
