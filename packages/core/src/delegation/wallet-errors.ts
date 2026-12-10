/**
 * Wallet failures that have a cause the user can fix, named as the rest of
 * the app names them (`lib/intuition/multivault.ts`): a site not authorized
 * on the chain (EIP-1193 code 4100) and a wallet on another network.
 */

const CHAIN_MISMATCH = new Set([
  "ConnectorChainMismatchError",
  "ChainMismatchError",
]);

/** Walks an error and its `cause` chain. */
function* chainOf(error: unknown): Generator<object> {
  let current: unknown = error;
  while (current && typeof current === "object") {
    yield current;
    current = "cause" in current ? current.cause : undefined;
  }
}

/** The user-facing cause of a wallet failure, or null when the error speaks for itself. */
export function walletFailure(
  error: unknown,
  chain: { id: number; name: string },
): string | null {
  for (const e of chainOf(error)) {
    if ("code" in e && e.code === 4100) {
      return (
        `Your wallet hasn't authorized this site on ${chain.name} (chain ${chain.id}). ` +
        `In your wallet, open the connected-sites settings for this site, allow ${chain.name}, then retry.`
      );
    }
    if (
      "name" in e &&
      typeof e.name === "string" &&
      CHAIN_MISMATCH.has(e.name)
    ) {
      return `Your wallet is on another network. Switch it to ${chain.name} (chain ${chain.id}), then retry.`;
    }
  }
  return null;
}
