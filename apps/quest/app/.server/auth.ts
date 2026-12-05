import { OpenAPI } from '@0xintuition/api'

import { combineHeaders, getAuthHeaders } from '@lib/utils/misc'
import { getRedirectToUrl } from '@lib/utils/redirect'
import { WALLET_COOKIE } from '@lib/utils/wallet-cookie'
import { redirect } from '@remix-run/node'
import { RedirectOptions, SessionUser } from 'app/types'
import { parse } from 'cookie'
import { isAddress } from 'viem'

/**
 * Server-side view of the connected wallet.
 *
 * The address comes from the `bp-wallet` cookie that the client sets once
 * RainbowKit connects (see `.client/wallet-cookie-sync.tsx`). It is NOT
 * cryptographically verified: treat it as "who the visitor says they are",
 * fine for reads and display, never for granting privileges. All writes are
 * signed client-side by the wallet itself. Add SIWE if that ever changes.
 */

export function getWalletFromCookie(request: Request): string | null {
  const cookies = parse(request.headers.get('Cookie') ?? '')
  const value = cookies[WALLET_COOKIE]
  return value && isAddress(value) ? value.toLowerCase() : null
}

export async function getUserId(request: Request): Promise<string | null> {
  return getWalletFromCookie(request)
}

export async function getUser(request: Request): Promise<SessionUser | null> {
  const address = getWalletFromCookie(request)
  return address ? { id: address, wallet: { address } } : null
}

export async function getUserWallet(request: Request): Promise<string | null> {
  return getWalletFromCookie(request)
}

export async function requireUserId(
  request: Request,
  options: RedirectOptions = {},
): Promise<string> {
  const userId = await getUserId(request)
  if (!userId) {
    throw await redirectToLogin({ request, options })
  }
  return userId
}

export async function requireUser(
  request: Request,
  options: RedirectOptions = {},
): Promise<SessionUser> {
  const user = await getUser(request)
  if (!user) {
    throw await redirectToLogin({ request, options })
  }
  return user
}

export async function requireUserWallet(
  request: Request,
  options: RedirectOptions = {},
): Promise<string> {
  const wallet = await getUserWallet(request)
  if (!wallet) {
    throw await redirectToLogin({ request, options })
  }
  return wallet
}

export async function requireAnonymous(
  request: Request,
  options: RedirectOptions = {},
): Promise<void> {
  const userId = await getUserId(request)
  if (userId) {
    throw await redirectToLogin({ request, options })
  }
}

export async function logout(
  {
    redirectTo = '/',
  }: {
    redirectTo?: string
  },
  responseInit?: ResponseInit,
) {
  throw redirect(redirectTo, {
    ...responseInit,
    headers: combineHeaders(
      { 'Set-Cookie': `${WALLET_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax` },
      responseInit?.headers,
    ),
  })
}

export async function redirectToLogin({
  request,
  // Must be the login page: '/' would bounce straight back to `redirectTo`.
  path = '/login',
  options = {},
}: {
  request: Request
  path?: string
  options?: RedirectOptions
}) {
  const redirectUrl = await getRedirectToUrl(request, path, options)
  return redirect(redirectUrl)
}

export async function setupAPI(_request: Request) {
  const apiUrl =
    typeof window !== 'undefined' ? window.ENV?.API_URL : process.env.API_URL

  OpenAPI.BASE = apiUrl
  // No auth token anymore (Privy removed); the API is called anonymously.
  OpenAPI.HEADERS = getAuthHeaders('') as Record<string, string>
}

export function updateClientAPIHeaders(accessToken: string | null) {
  const headers = getAuthHeaders(accessToken !== null ? accessToken : '')
  OpenAPI.HEADERS = headers as Record<string, string>
}
