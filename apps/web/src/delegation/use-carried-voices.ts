import {
  readCarriedVoicesThroughManager,
  type CarriedVoice,
} from "@intuition-box/core/delegation/carried-voices";
import { useQuery } from "@tanstack/react-query";
import type { Address, PublicClient } from "viem";

import {
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
  type Published,
} from "./use-delegation-env";

/**
 * The voices the connected wallet carries (spec/plan/profile.md "Decided" 6):
 * every delegation and relay published to it through the delegation account
 * (payload version 2, ADR 0047) that verifies on chain, with its
 * owner, domain, cap per quest and the budget left on the owner's voting
 * account. Receiving needs no signature. A revoked or expired one is not
 * shown (spec/plan/delegate-phase.md "Flow" 4).
 */

export type CarriedVoices =
  | { kind: "predicate-missing"; label: string }
  | { kind: "found"; voices: CarriedVoice[] };

/**
 * The carried voices' query, shared by "Voices I carry" and "My delegates"
 * (which passes them on, ADR 0017): one key, one read.
 */
export function carriedVoicesQuery({
  wallet,
  client,
  published,
}: {
  wallet: Address | undefined;
  client: PublicClient | undefined;
  published: () => Promise<Published>;
}) {
  return {
    queryKey: [...DELEGATION_KEY, "carried", wallet ?? null],
    queryFn: async (): Promise<CarriedVoices> => {
      if (!wallet || !client) throw new Error("Connect a wallet first");
      const reads = await published();
      if (reads.kind === "predicate-missing") return reads;
      const now = BigInt(Math.floor(Date.now() / 1000));
      return {
        kind: "found",
        voices: await readCarriedVoicesThroughManager(
          reads.ctx,
          client,
          wallet,
          now,
        ),
      };
    },
    ...DELEGATION_QUERY,
  };
}

export function useCarriedVoices() {
  const { wallet, client, deployment, published } = useDelegationEnv();
  const query = useQuery({
    ...carriedVoicesQuery({ wallet, client, published }),
    enabled: !!wallet && !!client && deployment.kind === "deployed",
  });
  return { data: query.data, isLoading: query.isLoading, error: query.error };
}
