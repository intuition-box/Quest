import { isAddress } from "viem";
import { deserialize, parseCookie } from "wagmi";
import { z } from "zod";

/** The cookie wagmi keeps its store in (see `lib/wagmi.ts`). */
const WAGMI_STORE_COOKIE = "wagmi.store";

/** What wagmi saves of a connection: its accounts, its chain and which connector made it. */
const savedConnection = z.object({
  accounts: z
    .array(z.string().refine((a) => isAddress(a, { strict: false })))
    .min(1),
  chainId: z.number().int().positive(),
  connector: z.object({
    id: z.string(),
    name: z.string(),
    type: z.string(),
    uid: z.string(),
  }),
});

/** What wagmi saves of its store: the connections, the current one and the chain. */
const savedState = z.object({
  chainId: z.number().int().positive(),
  connections: z.map(z.string(), savedConnection),
  current: z.string().nullable(),
});

/** The part of wagmi's State it saves in its cookie. */
export type SavedWalletState = z.infer<typeof savedState>;

/**
 * The wallet state wagmi left in its cookie, checked, or undefined. A cookie
 * this app did not write (another subdomain, an extension, a value cut
 * short) must not break the page: it reads as "not connected", and wagmi's
 * next write replaces it.
 */
export function readWalletState(
  request: Request,
): SavedWalletState | undefined {
  const value = parseCookie(
    request.headers.get("Cookie") ?? "",
    WAGMI_STORE_COOKIE,
  );
  if (!value) return undefined;
  try {
    const saved = savedState.safeParse(
      deserialize<{ state?: unknown }>(value).state,
    );
    return saved.success ? saved.data : undefined;
  } catch {
    return undefined;
  }
}
