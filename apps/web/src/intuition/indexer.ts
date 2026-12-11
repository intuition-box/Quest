import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import type { QueryClient } from "@tanstack/react-query";

const TX_EVENTS = /* GraphQL */ `
  query TxIndexed($hash: String!) {
    events(where: { transaction_hash: { _eq: $hash } }, limit: 1) {
      id
    }
  }
`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Resolves once the indexer has processed a transaction (its events are
 * queryable), or after `timeoutMs`. Returns whether it was seen.
 */
export async function waitForIndexer(
  hash: string,
  timeoutMs = 60_000,
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const d = await gqlRequest<{ events: Array<{ id: string }> }>(TX_EVENTS, {
        hash: hash.toLowerCase(),
      });
      if (d.events.length > 0) return true;
    } catch {
      // transient indexer error: keep polling
    }
    await sleep(1500);
  }
  return false;
}

/**
 * After a write: wait until the indexer has the transaction(s), then refetch
 * every graph query so the page shows the new state.
 */
export async function refreshAfterTx(
  queryClient: QueryClient,
  hashes: Array<string | undefined>,
): Promise<void> {
  const list = hashes.filter(Boolean) as string[];
  // the last transaction is indexed after the earlier ones
  if (list.length) await waitForIndexer(list[list.length - 1]);
  await queryClient.invalidateQueries({ queryKey: ["intuition"] });
}
