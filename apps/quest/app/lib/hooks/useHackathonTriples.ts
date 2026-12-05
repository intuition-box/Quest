import {
  GET_ATOM,
  GET_TRIPLES_WITH_POSITIONS,
  positionsAddress,
  useCurveId,
  useIntuitionQuery,
  type GetAtomData,
  type GetAtomVars,
  type GetTriplesWithPositionsData,
  type GetTriplesWithPositionsVars,
} from '@lib/intuition'
import { SUBMISSION_PREDICATE_LABEL } from 'app/consts'

interface UseHackathonTriplesProps {
  /** hackathon atom term_id (bytes32 hex) */
  hackathonId: string | undefined
  userAddress?: string
}

/** Triples to vote on, most-staked first (V2 `triples_order_by`). */
export const HACKATHON_TRIPLES_ORDER_BY = [
  { positions_aggregate: { count: 'desc_nulls_last' } },
  { counter_positions_aggregate: { count: 'desc_nulls_last' } },
  { term: { total_market_cap: 'desc_nulls_last' } },
]

/** Safety cap: the vote list is paginated client-side. */
const MAX_TRIPLES = 250 // the V2 indexer returns at most 250 rows

/**
 * The hackathon's submissions: every `(submission, "best entry", hackathon)`
 * triple — same predicate, object = the hackathon atom — with FOR / AGAINST
 * vault state and the user's positions on both sides.
 * The hackathon atom itself is also returned (`hackathon`, label = its name).
 */
export function useHackathonTriples({
  hackathonId,
  userAddress,
}: UseHackathonTriplesProps) {
  const curveId = useCurveId()

  const atomQuery = useIntuitionQuery<GetAtomData, GetAtomVars>(
    ['hackathon-atom'],
    GET_ATOM,
    { termId: hackathonId ?? '', curveId },
    { enabled: !!hackathonId },
  )

  const triplesQuery = useIntuitionQuery<
    GetTriplesWithPositionsData,
    GetTriplesWithPositionsVars
  >(
    ['hackathon-triples'],
    GET_TRIPLES_WITH_POSITIONS,
    {
      where: {
        object_id: { _eq: hackathonId },
        predicate: { label: { _eq: SUBMISSION_PREDICATE_LABEL } },
      },
      address: positionsAddress(userAddress),
      curveId,
      limit: MAX_TRIPLES,
      orderBy: HACKATHON_TRIPLES_ORDER_BY,
    },
    { enabled: !!hackathonId },
  )

  return {
    triplesData: triplesQuery.data,
    hackathon: atomQuery.data?.atom ?? null,
    loading: atomQuery.isLoading || triplesQuery.isLoading,
    error: atomQuery.error || triplesQuery.error,
  }
}
