import { useMemo } from "react";

import {
  readQuestSnapshot,
  signalQuestData,
  type SnapshotDeps,
} from "@intuition-box/core/delegation/signal-snapshot";
import { readMembershipClaims } from "@intuition-box/core/quests/resolution-reads";
import {
  memberVotes,
  scoreStandings,
} from "@intuition-box/core/quests/score-standings";
import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddress } from "viem";

import {
  indexerRequest,
  useDelegationEnv,
} from "@/delegation/use-delegation-env";
import { useCurveId } from "@/intuition/multivault";
import { QUEST_ADMINS } from "@/lib/constants";
import { useNow } from "@/lib/use-now";

import { useQuestStandings } from "./standings";

/**
 * The standings of a quest: live from the members' current positions while it
 * runs, and, once it has ended, as they stood at its snapshot block, the last
 * block at or before its end second (ADR 0076). Positions stay open after the end, so
 * current positions would let the result drift.
 *
 * The snapshot reuses the delegate signal's reads and cache keys (ADR 0021):
 * an ended quest's snapshot never changes, so it is read once per session.
 * Where the snapshot cannot be read (no deployment manifest on the chain, or a
 * failed read), the standings fall back to current positions and say so with
 * `source: 'live'`.
 */

const NO_VOTES: ReturnType<typeof memberVotes> = {
  byEntry: new Map(),
  voters: [],
};

const SESSION = {
  staleTime: Infinity,
  gcTime: Infinity,
  retry: 1,
  refetchOnWindowFocus: false,
} as const;

export function useQuestOutcome({
  questId,
  end,
}: {
  questId: string | undefined;
  end: Date | null | undefined;
}) {
  const curveId = useCurveId();
  const { client, deployment } = useDelegationEnv();
  const endDate = end ? end.toISOString() : "";
  const now = useNow(60_000);
  const ended = !!end && end.getTime() < now;

  const deps: SnapshotDeps | null = useMemo(
    () =>
      client && deployment.kind === "deployed"
        ? {
            client,
            gql: indexerRequest,
            multivault: deployment.config.multivault,
            admins: QUEST_ADMINS.filter((a) => isAddress(a)).map((a) =>
              getAddress(a),
            ),
            curveId: BigInt(curveId),
            deployBlock: deployment.deployBlock,
          }
        : null,
    [client, deployment, curveId],
  );
  const wanted = ended && !!questId && !!deps;

  const claims = useQuery({
    queryKey: ["delegate-signal", "claims"],
    queryFn: () => readMembershipClaims(indexerRequest),
    enabled: wanted,
    ...SESSION,
  });
  const snapshot = useQuery({
    queryKey: ["delegate-signal", "snapshot", curveId, questId, endDate],
    queryFn: () =>
      readQuestSnapshot(deps!, { id: questId!, endDate }, claims.data!),
    enabled: wanted && !!claims.data,
    ...SESSION,
  });
  const snapshotError = claims.error ?? snapshot.error ?? null;
  const useLive = !wanted || !!snapshotError;

  // current positions: a running quest, or an ended one whose snapshot cannot be read
  const live = useQuestStandings(useLive ? questId : undefined);

  const closed = useMemo(() => {
    if (!snapshot.data || !questId) return null;
    const { triples, members } = signalQuestData(
      { id: questId, title: "" },
      snapshot.data,
      [],
    );
    const { standings, totals } = scoreStandings([...triples]);
    return {
      standings,
      votes: memberVotes(triples),
      members: [...members],
      memberCount: members.length,
      memberVoters: [...totals.values()].filter((v) => v > 0).length,
      block: snapshot.data.block,
    };
  }, [snapshot.data, questId]);

  const liveVotes = useMemo(() => memberVotes(live.triples), [live.triples]);

  if (!useLive) {
    return {
      source: "snapshot" as const,
      ended,
      standings: closed?.standings ?? [],
      /** how each member split its vote, per entry */
      votes: closed?.votes ?? NO_VOTES,
      members: closed?.members ?? [],
      memberCount: closed?.memberCount ?? 0,
      memberVoters: closed?.memberVoters ?? 0,
      block: closed?.block ?? null,
      isLoading: !closed,
      error: null,
      snapshotError: null,
    };
  }
  return {
    source: "live" as const,
    ended,
    standings: live.standings,
    votes: liveVotes,
    members: live.members as string[],
    memberCount: live.members.length,
    memberVoters: live.memberVoters,
    block: null,
    isLoading: live.isLoading,
    error: live.error,
    /** why an ended quest shows current positions, when a read failed */
    snapshotError,
  };
}
