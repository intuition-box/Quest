import { useState } from 'react'

import { HACKATHON_TRIPLES_ORDER_BY } from '@lib/hooks/useHackathonTriples'
import {
  GET_TRIPLES_WITH_POSITIONS,
  positionsAddress,
  useCurveId,
  useIntuitionQuery,
  type GetTriplesWithPositionsData,
  type GetTriplesWithPositionsVars,
} from '@lib/intuition'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { useLoaderData } from '@remix-run/react'
import { getUser } from '@server/auth'

import { StakeDistribution } from '../../components/vote/StakeDistribution'
import { SearchBar } from '@components/vote/SearchBar'

/** Safety cap: V2 has far too many triples to list unfiltered. */
const MAX_TRIPLES = 100

export async function loader({ request }: LoaderFunctionArgs) {
  // Public: the wallet (if connected) only adds the visitor's own positions.
  const user = await getUser(request)
  return json({ userAddress: user?.wallet?.address ?? undefined })
}

const VotePage = () => {
  const { userAddress } = useLoaderData<typeof loader>()
  const [searchConditions, setSearchConditions] = useState<any[]>([])
  const [currentSearch, setCurrentSearch] = useState<{
    subject: string | null
    predicate: string | null
    object: string | null
  }>({
    subject: null,
    predicate: null,
    object: null,
  })

  const curveId = useCurveId()

  // Fetch triples data using GraphQL
  const {
    data: triplesData,
    isLoading,
    error,
  } = useIntuitionQuery<
    GetTriplesWithPositionsData,
    GetTriplesWithPositionsVars
  >(
    ['vote-list-triples', searchConditions],
    GET_TRIPLES_WITH_POSITIONS,
    {
      where: { _and: searchConditions },
      address: positionsAddress(userAddress),
      curveId,
      limit: MAX_TRIPLES,
      // Ordering by position counts / market cap over ALL V2 triples takes
      // 15-60s (indexer timeouts): without a filter, show the newest instead.
      orderBy: searchConditions.length
        ? HACKATHON_TRIPLES_ORDER_BY
        : [{ created_at: 'desc' }],
    },
  )

  const handleSearch = (search: {
    subject: string | null
    predicate: string | null
    object: string | null
  }) => {
    console.log('Search values:', search) // Pour le debug
    const conditions = []

    if (search.subject) {
      conditions.push({
        _and: [{ subject: { label: { _eq: search.subject } } }],
      })
    }
    if (search.predicate) {
      conditions.push({
        _and: [
          { predicate: { label: { _eq: search.predicate } } },
          { predicate: { label: { _neq: search.predicate + 's' } } },
        ],
      })
    }
    if (search.object) {
      conditions.push({
        _and: [
          { object: { label: { _eq: search.object } } },
          { object: { label: { _neq: search.object + 's' } } },
        ],
      })
    }

    console.log('Search conditions:', JSON.stringify(conditions, null, 2)) // Pour le debug
    setSearchConditions(conditions)
    setCurrentSearch(search)
  }

  // Loading state
  if (isLoading) {
    return <div className="p-4">Loading triples data...</div>
  }

  // Error state
  if (error) {
    return (
      <div className="p-4 text-red-500">
        Error loading triples: {(error as Error).message}
      </div>
    )
  }

  return (
    <div className="mx-auto mt-2 flex w-full max-w-4xl flex-col gap-4">
      {/* same inset as the vote cards below (VotingPageView pads sm:p-4) */}
      <div className="sm:px-4">
        <SearchBar onSearch={handleSearch} initialValues={currentSearch} />
      </div>
      {triplesData?.triples.length ? (
        <StakeDistribution
          // remount when the result set changes so sliders re-initialise
          key={JSON.stringify(searchConditions)}
          triplesData={triplesData}
          userAddress={userAddress}
        />
      ) : (
        <div className="p-4 text-gray-400">No claims found.</div>
      )}
    </div>
  )
}

export default VotePage
