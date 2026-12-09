import { useState } from 'react'

import { QUEST_TRIPLES_ORDER_BY } from '@/quests/use-quest-triples'
import {
  GET_TRIPLES_WITH_POSITIONS,
  positionsAddress,
  type GetTriplesWithPositionsData,
  type GetTriplesWithPositionsVars,
} from '@intuition-box/core/intuition/queries'
import { useCurveId } from '@/intuition/multivault'
import { useIntuitionQuery } from '@/intuition/use-intuition-query'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { useLoaderData } from '@remix-run/react'
import { getUser } from '@/lib/auth.server'
import { QUEST_SCOPE } from '@/quests/scope'

import { StakeDistribution } from '@/voting/stake-distribution'
import { SearchBar, type ClaimSearch } from '@/voting/search-bar'

/** Safety cap on how many claims are listed. */
const MAX_TRIPLES = 100

export async function loader({ request }: LoaderFunctionArgs) {
  // Public: the wallet (if connected) only adds the visitor's own positions.
  const user = await getUser(request)
  return json({ userAddress: user?.wallet?.address ?? undefined })
}

const VotePage = () => {
  const { userAddress } = useLoaderData<typeof loader>()
  const [searchConditions, setSearchConditions] = useState<any[]>([])
  const [currentSearch, setCurrentSearch] = useState<ClaimSearch>({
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
      where: { _and: [QUEST_SCOPE, ...searchConditions] },
      address: positionsAddress(userAddress),
      curveId,
      limit: MAX_TRIPLES,
      orderBy: QUEST_TRIPLES_ORDER_BY,
    },
    // keep showing the previous results while a new filter loads
    { placeholderData: (prev) => prev, live: true },
  )

  // Options come from the dropdowns, so labels match exactly.
  const handleSearch = (search: ClaimSearch) => {
    const conditions = (['subject', 'predicate', 'object'] as const)
      .filter((k) => search[k])
      .map((k) => ({ [k]: { label: { _eq: search[k] } } }))
    setSearchConditions(conditions)
    setCurrentSearch(search)
  }

  // Loading state
  if (isLoading) {
    return <div className="p-4">Loading entries…</div>
  }

  // Error state
  if (error) {
    return (
      <div className="p-4 text-ib-red">
        Entries couldn’t be loaded: {(error as Error).message}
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
        <div className="p-4 text-white/50">No claims found.</div>
      )}
    </div>
  )
}

export default VotePage
