import { useMemo } from "react";

import {
  GET_ATOM,
  GET_TRIPLES_DETAILED,
  type GetAtomData,
  type GetAtomVars,
  type GetTriplesDetailedData,
  type GetTriplesDetailedVars,
} from "@intuition-box/core/intuition/queries";
import {
  BEST_OF,
  META,
  QUEST_COLLECTION,
  QUEST_DURATION_DAYS,
} from "@intuition-box/core/quests/constants";
import {
  resolveQuestSchedule,
  type QuestStatus,
  type ScheduleTriple,
} from "@intuition-box/core/quests/schedule";
import { useQueries, useQuery } from "@tanstack/react-query";
import { getAddress } from "viem";

import { useCurveId } from "@/intuition/multivault";
import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { QUEST_ADMINS } from "@/lib/constants";

import { adminMetaValue } from "./ontology";

export type { QuestStatus };

/** Admins whose positions the schedule reads; the indexer's account ids are checksummed. */
const SCHEDULE_ADMINS = QUEST_ADMINS.map((a) => getAddress(a));

export interface Quest {
  /** quest atom bytes32 term_id (route param `$id`) */
  id: string;
  title: string;
  description: string;
  tags: string[];
  /** e.g. "250 USDC", from the quest's "total cash prize" claim */
  reward: string;
  imgSrc: string;
  startDate: string;
  endDate: string;
  /** 'UTC' when the dates are timestamp atoms: show them as UTC days (ADR 0010) */
  timeZone?: "UTC";
  /** the brief: the quest atom's `url` */
  briefUrl?: string;
  status: QuestStatus;
  createdAt: string;
}

/** Schema.org Thing JSON pinned to IPFS for a quest atom. */
export type QuestIpfsData = {
  name?: string;
  description?: string;
  image?: string;
  url?: string;
};

/** Shown when a quest atom has no image: the intuition.box mark. */
const DEFAULT_IMAGE = "/brand/icon-dark.svg";

const IPFS_GATEWAY =
  (import.meta.env?.VITE_IPFS_GATEWAY as string | undefined) ||
  "gateway.pinata.cloud";

/** ipfs://… → https gateway URL; other strings are returned unchanged. */
export const ipfsToGatewayUrl = (url?: string | null): string | undefined => {
  if (!url) return undefined;
  if (!url.startsWith("ipfs://")) return url;
  return `https://${IPFS_GATEWAY}/ipfs/${url.replace("ipfs://", "")}`;
};

export const isTermId = (id?: string | null): id is string =>
  !!id && /^0x[0-9a-fA-F]{64}$/.test(id);

async function fetchIpfsJson(
  data: string | null | undefined,
): Promise<QuestIpfsData | null> {
  if (!data?.startsWith("ipfs://")) return null;
  const res = await fetch(ipfsToGatewayUrl(data)!);
  if (!res.ok) throw new Error(`IPFS HTTP ${res.status}`);
  return (await res.json()) as QuestIpfsData;
}

const ipfsQueryOptions = (data: string | null | undefined) => ({
  queryKey: ["ipfs-json", data],
  queryFn: () => fetchIpfsJson(data),
  enabled: !!data?.startsWith("ipfs://"),
  staleTime: Infinity,
  retry: 1,
});

/**
 * Status from the admin schedule: timestamp atoms an admin holds shares on
 * (UTC instants, ADR 0002), else the pinned dates of quests scheduled before
 * them, read as whole days in the visitor's timezone (lib/quest/schedule.ts).
 */
export function questSchedule(
  meta: ScheduleTriple[] | null | undefined,
  now = new Date(),
) {
  return resolveQuestSchedule(meta, {
    admins: QUEST_ADMINS,
    now,
    durationDays: QUEST_DURATION_DAYS,
    startsOn: META.startsOn,
    endsOn: META.endsOn,
  });
}

/**
 * Every quest: triples `(quest, "best of", "Intuition.box Quest")`, from anyone.
 * Reward and pinned dates come from admin-created triples (see ontology.ts),
 * timestamp dates from triples an admin holds shares on (see schedule.ts).
 */
export function useQuests(options: { enabled?: boolean } = {}) {
  const curveId = useCurveId();
  const enabled = options.enabled ?? true;

  const {
    data: triplesData,
    isLoading,
    error,
  } = useIntuitionQuery<GetTriplesDetailedData, GetTriplesDetailedVars>(
    ["quests"],
    GET_TRIPLES_DETAILED,
    {
      where: {
        predicate: { label: { _eq: BEST_OF } },
        object: { label: { _eq: QUEST_COLLECTION } },
      },
      limit: 200,
      orderBy: [{ created_at: "desc" }],
      curveId,
      admins: SCHEDULE_ADMINS,
    },
    { enabled, live: true },
  );

  // Several "best of" atoms could exist: one quest per subject.
  const triples = useMemo(() => {
    const seen = new Set<string>();
    return (triplesData?.triples ?? []).filter((t) => {
      if (!t.subject || seen.has(t.subject.term_id)) return false;
      seen.add(t.subject.term_id);
      return true;
    });
  }, [triplesData]);

  // Description and brief URL are not indexed: fetch each quest's IPFS JSON.
  const ipfsResults = useQueries({
    queries: triples.map((t) => ipfsQueryOptions(t.subject?.data)),
  });

  const quests: Quest[] = triples.map((triple, i) => {
    const subject = triple.subject!;
    const ipfs = ipfsResults[i]?.data ?? null;
    const meta = subject.as_subject_triples;
    const schedule = questSchedule(meta);

    return {
      id: subject.term_id,
      title: subject.label || ipfs?.name || "Unnamed quest",
      description: ipfs?.description || "",
      tags: [],
      // object label is already "<amount> <ticker>"
      reward: adminMetaValue(meta, META.reward) || "",
      imgSrc:
        ipfsToGatewayUrl(subject.image) ||
        ipfsToGatewayUrl(ipfs?.image) ||
        DEFAULT_IMAGE,
      startDate: schedule.start?.toISOString() ?? "",
      endDate: schedule.end?.toISOString() ?? "",
      timeZone: schedule.timeZone,
      briefUrl: ipfs?.url || undefined,
      status: schedule.status,
      createdAt: triple.created_at,
    };
  });

  return { quests, isLoading, error };
}

/** One quest atom (by bytes32 term_id) + its IPFS JSON (description). */
export function useQuestAtom(termId: string | undefined) {
  const curveId = useCurveId();
  const valid = isTermId(termId);

  const atomQuery = useIntuitionQuery<GetAtomData, GetAtomVars>(
    ["quest-atom"],
    GET_ATOM,
    { termId: termId ?? "", curveId, admins: SCHEDULE_ADMINS },
    { enabled: valid },
  );
  const atom = atomQuery.data?.atom ?? null;
  const ipfsQuery = useQuery(ipfsQueryOptions(atom?.data));

  return {
    atom,
    ipfs: ipfsQuery.data ?? null,
    isLoading: valid && atomQuery.isLoading,
    isLoadingIpfs: ipfsQuery.isLoading && ipfsQuery.fetchStatus !== "idle",
    error: !valid
      ? new Error(`Invalid quest id: ${termId ?? "(none)"}`)
      : atomQuery.error,
    notFound: valid && atomQuery.isSuccess && !atom,
  };
}
