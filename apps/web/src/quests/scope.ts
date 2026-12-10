import {
  BEST_OF,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";

import { useIntuitionQuery } from "@/intuition/use-intuition-query";

/**
 * Quest claims only: proposals and quests (*, best of, Intuition.box Quest)
 * and entries (*, best of, <a quest>). Leaves out other apps' claims on the
 * same graph (e.g. BuildProof hackathons).
 */
export const QUEST_SCOPE = {
  predicate: { label: { _eq: BEST_OF } },
  _or: [
    { object: { label: { _eq: QUEST_COLLECTION } } },
    {
      object: {
        as_subject_triples: {
          predicate: { label: { _eq: BEST_OF } },
          object: { label: { _eq: QUEST_COLLECTION } },
        },
      },
    },
  ],
};

const GET_SCOPE_LABELS = /* GraphQL */ `
  query QuestScopeLabels($where: triples_bool_exp, $limit: Int) {
    triples(where: $where, limit: $limit) {
      subject {
        label
      }
      predicate {
        label
      }
      object {
        label
      }
    }
  }
`;

export type ClaimParts = { subject: string; predicate: string; object: string };

/** Subject / predicate / object labels of every quest claim, for search suggestions. */
export function useQuestClaimLabels() {
  const q = useIntuitionQuery<{
    triples: {
      subject: { label: string };
      predicate: { label: string };
      object: { label: string };
    }[];
  }>(
    ["quest-scope-labels"],
    GET_SCOPE_LABELS,
    { where: QUEST_SCOPE, limit: 1000 },
    { staleTime: 60_000 },
  );
  const claims: ClaimParts[] = (q.data?.triples ?? []).map((t) => ({
    subject: t.subject?.label ?? "",
    predicate: t.predicate?.label ?? "",
    object: t.object?.label ?? "",
  }));
  return { claims, isLoading: q.isLoading };
}
