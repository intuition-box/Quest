import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import { Text } from "@0xintuition/buildproof_ui";
import { Logomark } from "@intuition-box/ui/brand";
import { ConnectButton } from "@rainbow-me/rainbowkit";

import { DISCORD_URL } from "@/lib/constants";
import { safeRedirectPath } from "@/lib/redirect";
import { useAuth } from "@/lib/use-auth";

export default function Login() {
  const { authenticated } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = safeRedirectPath(searchParams.get("redirectTo"));

  useEffect(() => {
    if (authenticated) {
      // Give WalletCookieSync a tick to write the cookie before loaders run.
      const t = setTimeout(() => navigate(redirectTo, { replace: true }), 50);
      return () => clearTimeout(t);
    }
  }, [authenticated, navigate, redirectTo]);

  return (
    <div>
      <div className="flex h-screen w-full flex-col justify-between p-8">
        {/* spacer: keeps the sign-in block vertically centred */}
        <div aria-hidden />
        <div className="flex flex-col items-center text-center">
          <Logomark size={40} className="mb-6 text-white" />
          <Text variant="heading4" weight="semibold" className="mb-4">
            Sign in to Intuition.box Quest
          </Text>
          <Text variant="body" className="mb-10 text-secondary-foreground/60">
            Connect your wallet to submit entries and vote.
          </Text>
          <ConnectButton showBalance={false} />
        </div>
        <div className="flex items-center justify-center gap-1 max-sm:flex-col max-sm:items-center max-sm:gap-2 max-sm:text-center">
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
  );
}
