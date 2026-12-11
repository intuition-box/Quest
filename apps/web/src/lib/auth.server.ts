import { redirect } from "react-router";

import { parse } from "cookie";
import { isAddress } from "viem";

import { combineHeaders } from "./misc";
import { RedirectOptions } from "./navigation";
import { getRedirectToUrl } from "./redirect";
import { SessionUser } from "./session-user";
import { WALLET_COOKIE } from "./wallet-cookie";

/**
 * Server-side view of the connected wallet.
 *
 * The address comes from the `bp-wallet` cookie that the client sets once
 * RainbowKit connects (see `components/wallet-cookie-sync.tsx`). It is NOT
 * cryptographically verified: treat it as "who the visitor says they are",
 * fine for reads and display, never for granting privileges. All writes are
 * signed client-side by the wallet itself. Add SIWE if that ever changes.
 */

export function getWalletFromCookie(request: Request): string | null {
  const cookies = parse(request.headers.get("Cookie") ?? "");
  const value = cookies[WALLET_COOKIE];
  return value && isAddress(value) ? value.toLowerCase() : null;
}

export async function getUser(request: Request): Promise<SessionUser | null> {
  const address = getWalletFromCookie(request);
  return address ? { id: address, wallet: { address } } : null;
}

/**
 * What a loader knows of the page it serves: the request, with its cookies,
 * and the page's URL, which the loader gets without the `.data` suffix
 * `request.url` keeps on a client navigation.
 */
export interface PageRequest {
  request: Request;
  url: URL;
}

/** The connected wallet, or a redirect to the login page that comes back to this page. */
export function requireUserWallet(
  { request, url }: PageRequest,
  options: RedirectOptions = {},
): string {
  const wallet = getWalletFromCookie(request);
  // The login page, which sends the visitor back to `redirectTo` once connected
  if (!wallet) throw redirect(getRedirectToUrl(url, "/login", options));
  return wallet;
}

export async function logout(
  {
    redirectTo = "/",
  }: {
    redirectTo?: string;
  },
  responseInit?: ResponseInit,
) {
  throw redirect(redirectTo, {
    ...responseInit,
    headers: combineHeaders(
      { "Set-Cookie": `${WALLET_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax` },
      responseInit?.headers,
    ),
  });
}
