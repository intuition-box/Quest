import { invariant } from "./misc";
import { RedirectOptions } from "./navigation";
import { PATHS } from "./paths";

const DEFAULT_REDIRECT_TO = "/";

/** Any fixed origin: it only lets `URL` read a path the way a browser would. */
const THIS_SITE = "http://this-site.invalid";

/**
 * A path on this site to send someone to, or `fallback`. The target is read
 * the way a browser reads it, so `//host`, `/\host` and `/<tab>/host` all
 * count as another site, and so does a path that normalizes to `//host`
 * (`/..//host`). What comes back is percent-encoded, so it always fits in a
 * Location header.
 */
export function safeRedirectPath(
  target: string | null | undefined,
  fallback: string = PATHS.APP,
): string {
  if (!target?.startsWith("/")) return fallback;
  let url: URL;
  try {
    url = new URL(target, THIS_SITE);
  } catch {
    return fallback;
  }
  if (url.origin !== THIS_SITE) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  return path.startsWith("//") ? fallback : path;
}

export async function getRedirectToUrl(
  request: Request,
  path: string = DEFAULT_REDIRECT_TO,
  options: RedirectOptions = {},
) {
  invariant(request, "Request is required");
  const requestUrl = new URL(request.url);

  // Determine the redirectTo value
  const redirectTo =
    options.redirectTo === null
      ? null
      : (options.redirectTo ?? `${requestUrl.pathname}${requestUrl.search}`);

  // Create URLSearchParams if redirectTo is not null
  const params = redirectTo ? new URLSearchParams({ redirectTo }) : null;

  // Construct the final redirect URL
  const redirectUrl = [path, params?.toString()].filter(Boolean).join("?");

  return redirectUrl;
}
