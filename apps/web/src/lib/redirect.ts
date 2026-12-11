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

/**
 * `path` (the login page) asking to send the visitor back to `url`, the page
 * they asked for. `url` is the loader's: `request.url` ends in `.data` on a
 * client navigation, and coming back there would show the page's raw data.
 */
export function getRedirectToUrl(
  url: URL,
  path: string = DEFAULT_REDIRECT_TO,
  options: RedirectOptions = {},
): string {
  const redirectTo = options.redirectTo ?? `${url.pathname}${url.search}`;
  return redirectTo
    ? `${path}?${new URLSearchParams({ redirectTo }).toString()}`
    : path;
}
