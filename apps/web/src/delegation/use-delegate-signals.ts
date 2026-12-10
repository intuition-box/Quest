import {
  delegateSignals,
  lastEndedQuests,
  type DelegateSignal,
  type SignalQuestData,
} from "@intuition-box/core/delegation/delegate-signal";
import {
  readDelegateShares,
  readQuestSnapshot,
  signalQuestData,
  type SnapshotDeps,
} from "@intuition-box/core/delegation/signal-snapshot";
import { readMembershipClaims } from "@intuition-box/core/quests/resolution-reads";
import { useQueries, useQuery } from "@tanstack/react-query";
import { getAddress, isAddress, type Address } from "viem";

import { QUEST_ADMINS } from "@/lib/constants";

import { indexerRequest, useDelegationEnv } from "./use-delegation-env";

/**
 * The signal on each delegate shown in "My delegates" (ADR 0021): how it
 * voted on the last 5 ended quests, read at each quest's snapshot block (the
 * block the resolution script reads, ADR 0022) through the batched client
 * (ADR 0019). An ended quest's snapshot never changes, so its entries,
 * members and prices are kept for the session; a delegate added later costs
 * one batch per quest for its own shares. Nothing polls.
 */

const SESSION = {
  staleTime: Infinity,
  gcTime: Infinity,
  retry: 1,
  refetchOnWindowFocus: false,
} as const;

export function useDelegateSignals({
  quests,
  delegates,
  curveId,
  admins = QUEST_ADMINS,
}: {
  quests: ReadonlyArray<{
    id: string;
    title: string;
    status: string;
    endDate: string;
  }>;
  delegates: readonly Address[];
  curveId: string;
  /** The quest admins who decide membership; the app's own by default. */
  admins?: readonly string[];
}) {
  const { client, deployment } = useDelegationEnv();
  const ended = lastEndedQuests(quests);
  const endDates = new Map(quests.map((q) => [q.id, q.endDate]));
  const shown = [...new Set(delegates.map((d) => getAddress(d)))].sort();
  const ready =
    !!client &&
    deployment.kind === "deployed" &&
    ended.length > 0 &&
    shown.length > 0;
  const deps: SnapshotDeps | null =
    client && deployment.kind === "deployed"
      ? {
          client,
          gql: indexerRequest,
          multivault: deployment.config.multivault,
          admins: admins.filter((a) => isAddress(a)).map((a) => getAddress(a)),
          curveId: BigInt(curveId),
          deployBlock: deployment.deployBlock,
        }
      : null;

  const claims = useQuery({
    queryKey: ["delegate-signal", "claims"],
    queryFn: () => readMembershipClaims(indexerRequest),
    enabled: ready,
    ...SESSION,
  });
  const snapshots = useQueries({
    queries: ended.map((q) => ({
      queryKey: [
        "delegate-signal",
        "snapshot",
        curveId,
        q.id,
        endDates.get(q.id),
      ],
      queryFn: () =>
        readQuestSnapshot(
          deps!,
          { id: q.id, endDate: endDates.get(q.id) ?? "" },
          claims.data!,
        ),
      enabled: ready && !!deps && !!claims.data,
      ...SESSION,
    })),
  });
  const shares = useQueries({
    queries: ended.map((q, i) => ({
      queryKey: ["delegate-signal", "shares", curveId, q.id, shown],
      queryFn: () => readDelegateShares(deps!, snapshots[i].data!, shown),
      enabled: ready && !!deps && !!snapshots[i].data,
      ...SESSION,
    })),
  });

  const signals: Record<string, DelegateSignal> = {};
  if (ready && shares.every((s) => s.data)) {
    const questData: SignalQuestData[] = ended.map((q, i) =>
      signalQuestData(q, snapshots[i].data!, shares[i].data!),
    );
    for (const s of delegateSignals({ delegates: shown, questData }))
      signals[s.delegate] = s;
  }
  const error =
    [claims, ...snapshots, ...shares].find((q) => q.error)?.error ?? null;
  const isLoading = ready && !error && Object.keys(signals).length === 0;
  return { signals, isLoading, error };
}
