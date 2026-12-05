import { StakeDistribution } from '@components/vote/StakeDistribution'
import { useHackathonTriples } from '@lib/hooks/useHackathonTriples'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { useLoaderData, useParams } from '@remix-run/react'
import { getUser } from '@server/auth'

export async function loader({ request }: LoaderFunctionArgs) {
  // Anyone can browse submissions and votes; voting itself asks to connect.
  const user = await getUser(request)
  return json({ userAddress: user?.wallet?.address ?? undefined })
}

export default function VotePage() {
  const { userAddress } = useLoaderData<typeof loader>()
  // `id` is the hackathon atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams()
  const { triplesData, loading, error } = useHackathonTriples({
    hackathonId: id,
    userAddress,
  })

  if (loading) {
    return <div className="p-4">Loading triples data...</div>
  }

  if (error) {
    return (
      <div className="p-4 text-red-500">
        Error loading triples: {String(error)}
      </div>
    )
  }

  if (!triplesData?.triples.length) {
    return (
      <div className="p-4 text-gray-400">
        No submissions to vote on for this hackathon yet.
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 mt-2">
      <StakeDistribution triplesData={triplesData} userAddress={userAddress} />
    </div>
  )
}
