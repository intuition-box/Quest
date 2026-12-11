import type { Address } from "viem";

/**
 * The hand-over between the member's agent and their profile, without a
 * pasted code (ADR 0104). The agent opens the profile with the setup code in
 * the address fragment, which no server sees, and a return address on the
 * member's own computer; the profile sends the link code there once the
 * limits are signed. Both codes are checked on arrival, as when pasted.
 */

/** The fragment's keys. */
const SETUP_KEY = "agent-setup";
const RETURN_KEY = "return";

export interface Handoff {
  setupCode: string;
  /** Where the link code goes; null when none was given or it is not on this computer. */
  returnUrl: string | null;
}

/**
 * Whether `url` is the agent's listener on this computer: plain HTTP on the
 * loopback address, with a port and a path. Nothing else is ever sent a code.
 */
export function isLocalReturn(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
    parsed.port !== "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname.length > 1 &&
    parsed.search === "" &&
    parsed.hash === ""
  );
}

/** What the agent put in the address fragment, or null when it holds no setup. */
export function readHandoff(hash: string): Handoff | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const setupCode = params.get(SETUP_KEY)?.trim();
  if (!setupCode) return null;
  const given = params.get(RETURN_KEY);
  return {
    setupCode,
    returnUrl: given && isLocalReturn(given) ? given : null,
  };
}

/** The same hand-over as a page the browser opens, when the request is blocked. */
export const handoffPageUrl = (returnUrl: string, linkCode: string): string =>
  `${returnUrl}?link=${encodeURIComponent(linkCode)}`;

export type Delivery = { ok: true } | { ok: false; reason: string };

/** Sends the link code to the agent's listener, and says what it answered. */
export async function sendLinkCode(
  returnUrl: string,
  linkCode: string,
  request: typeof fetch = fetch,
): Promise<Delivery> {
  if (!isLocalReturn(returnUrl))
    return { ok: false, reason: "The return address is not on this computer." };
  try {
    const response = await request(returnUrl, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: linkCode,
    });
    if (response.ok) return { ok: true };
    const answer = (await response.json().catch(() => null)) as {
      reason?: unknown;
    } | null;
    return {
      ok: false,
      reason:
        typeof answer?.reason === "string"
          ? answer.reason
          : "Your agent refused the limits.",
    };
  } catch {
    return {
      ok: false,
      reason:
        "Your agent did not answer on this computer. It may have stopped waiting.",
    };
  }
}

/** Where the return address is kept while the member sets the limits: this tab only. */
const slot = (wallet: Address) => `quest:agent-return:${wallet.toLowerCase()}`;

export function keepReturn(wallet: Address, returnUrl: string): void {
  try {
    window.sessionStorage.setItem(slot(wallet), returnUrl);
  } catch {
    // a browser without session storage: the member hands the limits over by hand
  }
}

export function loadReturn(wallet: Address): string | null {
  try {
    const kept = window.sessionStorage.getItem(slot(wallet));
    return kept && isLocalReturn(kept) ? kept : null;
  } catch {
    return null;
  }
}

export function forgetReturn(wallet: Address): void {
  try {
    window.sessionStorage.removeItem(slot(wallet));
  } catch {
    // nothing was kept
  }
}
