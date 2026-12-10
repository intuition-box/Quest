import { useMemo } from "react";

import {
  atlasLabels,
  countAtlasSignals,
  readAtlasRows,
  type AtlasRows,
  type AtlasSignals,
} from "@intuition-box/core/delegation/atlas-signals";
import { delegationLinksThroughManager } from "@intuition-box/core/delegation/published-delegations";
import {
  liveVoices,
  voicesCarried,
  type LiveVoice,
  type VoicesCarried,
} from "@intuition-box/core/delegation/voices-carried";
import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import { INTUITION_NETWORKS } from "@intuition-box/core/intuition/network";
import { useQuery } from "@tanstack/react-query";
import { getAddress, type Address } from "viem";

import { accountName } from "@/components/account-picker";

import {
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
} from "./use-delegation-env";

/**
 * What the delegate picker shows beside a delegate
 * (spec/brainstorm/delegate-picker-signals.md): the voices it already
 * carries, from Quest's own publications, and what other accounts say about
 * it on the Intuition graph (trust, Governance skill).
 *
 * Two reads, neither polled: every live link published through the
 * delegation managers once (what the Delegations page draws), and one request per Intuition network for the delegates
 * shown. Each fails on its own: a missing signal never hides the other.
 */

export type DelegateReputation = {
  /** Undefined while reading or when the read failed; a delegate carrying nothing reads as zero. */
  carried: VoicesCarried | undefined;
  atlas: AtlasSignals | undefined;
  /** The name the indexers give the accounts behind the attestations, by checksummed address, when they have one. */
  names: Readonly<Record<string, string>>;
};

/**
 * Atlas's attestations are read on both Intuition networks and merged,
 * whatever network Quest votes on: atlas.box has minted on mainnet and on
 * testnet (zet.box's skills are on testnet only, most of its trust on
 * mainnet only), and a wallet has the same address on both. An account
 * attesting on both counts once. One network failing leaves the other's.
 */
const ATLAS_NETWORKS = [INTUITION_NETWORKS.mainnet, INTUITION_NETWORKS.testnet];
async function readAtlasEverywhere(
  delegates: readonly Address[],
): Promise<AtlasRows> {
  const reads = await Promise.allSettled(
    ATLAS_NETWORKS.map((network) =>
      readAtlasRows(
        (query, variables) => gqlRequest(query, variables, network.graphqlUrl),
        delegates,
      ),
    ),
  );
  const read = reads.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  if (read.length === 0) throw (reads[0] as PromiseRejectedResult).reason;
  // mainnet first: where an account is named on both, its mainnet name is kept last
  return {
    relations: read.flatMap((r) => r.relations),
    attributes: read.flatMap((r) => r.attributes),
  };
}

const NONE: VoicesCarried = { voices: 0, members: 0 };
/** The indexer's attestations move slowly: kept a few minutes. */
const ATLAS_QUERY = {
  staleTime: 5 * 60_000,
  retry: 1,
  refetchOnWindowFocus: false,
} as const;

export function useDelegateReputation({
  delegates,
  isMember,
}: {
  delegates: readonly Address[];
  isMember: (address: string) => boolean;
}) {
  const { client, deployment, published } = useDelegationEnv();
  const shown = useMemo(
    () => [...new Set(delegates.map((d) => getAddress(d)))].sort(),
    [delegates],
  );

  const voices = useQuery({
    queryKey: [...DELEGATION_KEY, "voices-carried"],
    queryFn: async (): Promise<LiveVoice[]> => {
      if (!client) throw new Error("No chain client");
      const reads = await published();
      // no `delegates to` predicate: nothing is published, nobody carries a voice
      if (reads.kind !== "found") return [];
      const [links, block] = await Promise.all([
        delegationLinksThroughManager(reads.ctx),
        client.getBlock(),
      ]);
      return liveVoices(links, block.timestamp);
    },
    enabled: !!client && deployment.kind === "deployed",
    ...DELEGATION_QUERY,
  });
  const atlas = useQuery({
    queryKey: ["atlas-signals", "both-networks", shown],
    queryFn: () => readAtlasEverywhere(shown),
    enabled: shown.length > 0,
    ...ATLAS_QUERY,
  });

  const carriedBy = useMemo(
    () => (voices.data ? voicesCarried(voices.data, isMember) : null),
    [voices.data, isMember],
  );
  const atlasBy = useMemo(
    () => (atlas.data ? countAtlasSignals(atlas.data, shown, isMember) : null),
    [atlas.data, shown, isMember],
  );

  const names = useMemo(() => {
    const kept: Record<string, string> = {};
    for (const [a, label] of Object.entries(
      atlas.data ? atlasLabels(atlas.data) : {},
    )) {
      const name = accountName(label);
      if (name) kept[a] = name;
    }
    return kept;
  }, [atlas.data]);

  const of = (address: string): DelegateReputation => {
    const key = getAddress(address);
    return {
      carried: carriedBy ? (carriedBy[key] ?? NONE) : undefined,
      atlas: atlasBy?.[key],
      names,
    };
  };
  return { of, isLoading: voices.isLoading || atlas.isLoading };
}
