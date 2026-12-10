import {
  GET_ATOM,
  GET_TRIPLES_WITH_POSITIONS,
  positionsAddress,
  type GetAtomData,
  type GetAtomVars,
  type GetTriplesWithPositionsData,
  type GetTriplesWithPositionsVars,
} from "@intuition-box/core/intuition/queries";
import { BEST_OF } from "@intuition-box/core/quests/constants";

import { useCurveId } from "@/intuition/multivault";
import { useIntuitionQuery } from "@/intuition/use-intuition-query";

interface UseQuestTriplesProps {
  /** quest atom term_id (bytes32 hex) */
  questId: string | undefined;
  userAddress?: string;
}

/** Triples to vote on, most-staked first (V2 `triples_order_by`). */
export const QUEST_TRIPLES_ORDER_BY = [
  { positions_aggregate: { count: "desc_nulls_last" } },
  { counter_positions_aggregate: { count: "desc_nulls_last" } },
  { term: { total_market_cap: "desc_nulls_last" } },
];

/** Safety cap: the vote list is paginated client-side. */
const MAX_TRIPLES = 250; // the V2 indexer returns at most 250 rows

/**
 * The quest's submissions: every `(entry, "best of", quest)`
 * triple — same predicate, object = the quest atom — with FOR / AGAINST
 * vault state and the user's positions on both sides.
 * The quest atom itself is also returned (`quest`, label = its name).
 * With the "Intuition.box Quest" atom as `questId`, the triples are the quest
 * proposals: `(quest, "best of", "Intuition.box Quest")`.
 */
export function useQuestTriples({
  questId,
  userAddress,
}: UseQuestTriplesProps) {
  const curveId = useCurveId();

  const atomQuery = useIntuitionQuery<GetAtomData, GetAtomVars>(
    ["quest-atom"],
    GET_ATOM,
    { termId: questId ?? "", curveId },
    { enabled: !!questId },
  );

  const triplesQuery = useIntuitionQuery<
    GetTriplesWithPositionsData,
    GetTriplesWithPositionsVars
  >(
    ["quest-triples"],
    GET_TRIPLES_WITH_POSITIONS,
    {
      where: {
        object_id: { _eq: questId },
        predicate: { label: { _eq: BEST_OF } },
      },
      address: positionsAddress(userAddress),
      curveId,
      limit: MAX_TRIPLES,
      orderBy: QUEST_TRIPLES_ORDER_BY,
    },
    { enabled: !!questId, live: true },
  );

  return {
    triplesData: triplesQuery.data,
    quest: atomQuery.data?.atom ?? null,
    loading: atomQuery.isLoading || triplesQuery.isLoading,
    error: atomQuery.error || triplesQuery.error,
  };
}
