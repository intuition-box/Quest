import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";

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
          <Logomark size={40} className="mb-6 text-contrast" />
          <h1 className="mb-4 text-3xl font-semibold text-contrast">
            Sign in to Intuition.box Quest
          </h1>
          <p className="mb-10 text-muted">
            Connect your wallet to submit entries and vote.
          </p>
          <ConnectButton showBalance={false} />
        </div>
        <div className="flex items-center justify-center gap-1 max-sm:flex-col max-sm:items-center max-sm:gap-2 max-sm:text-center">
          <p className="text-muted">Have a question or need help?</p>
          <a
            href={DISCORD_URL}
            target="_blank"
            rel="noreferrer"
            className="text-contrast underline-offset-4 hover:underline"
          >
            Ask on Discord
          </a>
        </div>
      </div>
    </div>
  );
}
