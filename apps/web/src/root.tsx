import { useEffect, type ReactNode } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  useLocation,
  Scripts,
  ScrollRestoration,
} from "react-router";

import { Toaster } from "@waveso/ui/toast";
import { parse } from "cookie";
import { useAccount, useSwitchChain } from "wagmi";

import { ErrorPage } from "@/components/error-page";
import { Providers } from "@/components/providers";
import { RootLayout, SIDEBAR_COOKIE } from "@/components/root-layout";
import { CURRENT_ENV } from "@/lib/constants";
import { getEnv } from "@/lib/env.server";
import { getChainEnvConfig } from "@/lib/environment";
import { RenderedAt } from "@/lib/use-now";
import { readWalletState } from "@/lib/wallet-state.server";

import type { Route } from "./+types/root";

import "./globals.css";

// GraphQL: Intuition V2 indexer, see packages/core/src/intuition (endpoint chosen by deploy env).

const SITE_URL = "https://quest.dao.intuition.box";
const TITLE = "Intuition.box Quest";
const DESCRIPTION =
  "One quest every week. Members take it on, and the community picks the winners and splits the reward, on the Intuition graph.";
const OG_IMAGE = `${SITE_URL}/og.png`;

export const meta: Route.MetaFunction = ({ loaderData }) => {
  return [
    { title: loaderData ? TITLE : `Error | ${TITLE}` },
    { name: "description", content: DESCRIPTION },
    // the browser's bar matches the page: Paper's white or Graphite's page
    {
      name: "theme-color",
      media: "(prefers-color-scheme: light)",
      content: "#ffffff",
    },
    {
      name: "theme-color",
      media: "(prefers-color-scheme: dark)",
      content: "#28292e",
    },
    { property: "og:type", content: "website" },
    { property: "og:url", content: SITE_URL },
    { property: "og:site_name", content: "Intuition.box" },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:image", content: OG_IMAGE },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { property: "og:locale", content: "en_US" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: TITLE },
    { name: "twitter:description", content: DESCRIPTION },
    { name: "twitter:image", content: OG_IMAGE },
  ];
};

export const links: Route.LinksFunction = () => [
  { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
  { rel: "icon", href: "/brand/icon-dark.svg", type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Google+Sans+Flex:wght@400;500;600;700&display=swap",
  },
];

export async function loader({ request }: Route.LoaderArgs) {
  const cookies = parse(request.headers.get("Cookie") ?? "");
  return {
    env: getEnv(),
    // the wallet the browser is about to restore, checked; never the raw
    // Cookie header, which can hold HttpOnly cookies
    walletState: readWalletState(request),
    // open unless the visitor closed it
    sidebarOpen: cookies[SIDEBAR_COOKIE] !== "false",
    // the browser's first render reads this time too, so the two renders agree
    renderedAt: Date.now(),
  };
}

/**
 * The document around every page, the error page included. Paper and
 * Graphite follow the system: Wave UI's themes read prefers-color-scheme.
 * On /docs, Fumadocs' theme script puts its `light` or `dark` class on
 * <html> before React hydrates, so that one element's attributes may differ
 * from the server's: `suppressHydrationWarning` covers them, and only them.
 */
export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="bg-foundation text-contrast antialiased">
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App({ loaderData }: Route.ComponentProps) {
  return (
    <RenderedAt value={loaderData.renderedAt}>
      <Toaster position="top-right" />
      <Providers
        walletConnectProjectId={loaderData.env.WALLETCONNECT_PROJECT_ID}
        walletState={loaderData.walletState}
      >
        <AppLayout sidebarOpen={loaderData.sidebarOpen} />
      </Providers>
    </RenderedAt>
  );
}

function AppLayout({ sidebarOpen }: { sidebarOpen: boolean }) {
  const { chain } = useAccount();
  const { switchChain } = useSwitchChain();
  const { pathname } = useLocation();

  useEffect(() => {
    if (chain?.id !== getChainEnvConfig(CURRENT_ENV).chainId && switchChain) {
      switchChain({
        chainId: getChainEnvConfig(CURRENT_ENV).chainId,
      });
    }
  }, [chain, switchChain]);
  // the documentation has its own layout (Fumadocs): the app's menu and page width step aside
  if (pathname === "/docs" || pathname.startsWith("/docs/")) return <Outlet />;
  return (
    <RootLayout sidebarOpen={sidebarOpen}>
      <Outlet />
    </RootLayout>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let statusCode;
  let title;
  let description;

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
    if (error.status === 404) {
      title = "Page not found";
      description = `Unfortunately, the page you are looking for does not exist.\n If you believe this is a mistake, please let us know and we'll get it sorted out.`;
    } else {
      title = error.statusText;
      description = error.data;
    }
  }

  return (
    <main>
      <ErrorPage
        isAtRoot
        routeName="root"
        statusCode={statusCode}
        title={title}
        description={description}
      />
    </main>
  );
}
