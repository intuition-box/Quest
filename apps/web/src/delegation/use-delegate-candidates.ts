import { useMemo } from "react";

import { readAtlasAccounts } from "@intuition-box/core/delegation/atlas-signals";
import {
  delegateSuggestions,
  participationSuggestions,
  type DelegateSuggestion,
} from "@intuition-box/core/delegation/participation";
import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import { INTUITION_NETWORKS } from "@intuition-box/core/intuition/network";
import { useQuery } from "@tanstack/react-query";
import { getAddress, type Address } from "viem";

import { useQuestMembers } from "@/quests/standings";

import {
  DELEGATION_KEY,
  indexerRequest,
  useDelegationEnv,
} from "./use-delegation-env";

/** A candidate, and how many Atlas attestations are on it (0 when Atlas says nothing of it). */
export type DelegateCandidate = DelegateSuggestion & { attestations: number };

/**
 * Who the onboarding offers as delegates. First the people of Atlas (user,
 * 2026-12-08): every account with an attestation other than a follow on Intuition mainnet, where
 * atlas.box mints for real; testnet holds a few hundred test accounts and is
 * left out of the list (its attestations still show on a card). Members come
 * first among them, then the most attested. Then the others, as ADR 0013
 * orders them: members, then the accounts that voted, by participation. The
 * wallet asking is left out. Needs no wallet.
 */
export function useDelegateCandidates(exclude?: Address) {
  const { deployment } = useDelegationEnv();
  const {
    members,
    isLoading: loadingMembers,
    error: membersError,
  } = useQuestMembers();
  const ids =
    deployment.kind === "deployed"
      ? {
          bestOfId: deployment.config.bestOfId,
          collectionId: deployment.config.collectionId,
        }
      : null;

  const voters = useQuery({
    queryKey: [...DELEGATION_KEY, "participation"],
    queryFn: () => participationSuggestions(indexerRequest, ids!),
    enabled: !!ids,
    staleTime: 60_000,
  });
  const atlas = useQuery({
    queryKey: ["atlas-accounts", "mainnet"],
    queryFn: () =>
      readAtlasAccounts((query, variables) =>
        gqlRequest(query, variables, INTUITION_NETWORKS.mainnet.graphqlUrl),
      ),
    staleTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const memberKey = members.join(",");
  const candidates: DelegateCandidate[] = useMemo(() => {
    const known = delegateSuggestions({
      members,
      participants: voters.data ?? [],
      exclude,
    });
    const byAccount = new Map(known.map((c) => [c.account, c]));
    const self = exclude ? getAddress(exclude) : null;
    const fromAtlas = (atlas.data ?? [])
      .filter((a) => a.account !== self)
      .map((a) => ({
        ...(byAccount.get(a.account) ?? {
          account: a.account,
          label: a.label,
          quests: 0,
          member: false,
        }),
        attestations: a.attestations,
      }))
      // members first; the list is already most attested first
      .sort((a, b) => Number(b.member) - Number(a.member));
    const listed = new Set(fromAtlas.map((c) => c.account));
    return [
      ...fromAtlas,
      ...known
        .filter((c) => !listed.has(c.account))
        .map((c) => ({ ...c, attestations: 0 })),
    ];
    // the member list is rebuilt each render; its content is the key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberKey, voters.data, atlas.data, exclude]);

  return {
    candidates,
    memberCount: members.length,
    isLoading: loadingMembers || (!!ids && voters.isLoading) || atlas.isLoading,
    // Atlas failing leaves the members and the voters
    error: membersError ?? voters.error,
  };
}
