import { readRedeemers } from "@intuition-box/core/delegation/delegated-votes";
import { delegationClient } from "@intuition-box/core/delegation/rpc-client";
import { useQueries } from "@tanstack/react-query";
import type { Address, Hex } from "viem";

import { DELEGATION_KEY } from "@/delegation/use-delegation-env";

/**
 * Who cast each delegated vote of the feed (ADR 0020): transaction hash →
 * the delegate who sent it. The reads of one load go out together and are
 * folded into one JSON-RPC batch by the delegation client; a hash is read
 * once and kept, so the feed's polls add none, and one that fails just has
 * no mark.
 */
export function useRedeemers(hashes: readonly Hex[]): Record<string, Address> {
  const results = useQueries({
    queries: hashes.map((hash) => ({
      queryKey: [...DELEGATION_KEY, "redeemer", hash],
      queryFn: async () => {
        const sender = (await readRedeemers(delegationClient(), [hash]))[hash];
        if (!sender) throw new Error(`Could not read the sender of ${hash}`); // left out of the result, retried once
        return sender;
      },
      staleTime: Infinity,
      retry: 1,
      refetchOnWindowFocus: false,
    })),
  });
  const redeemers: Record<string, Address> = {};
  results.forEach((r, i) => {
    if (r.data) redeemers[hashes[i]] = r.data;
  });
  return redeemers;
}
