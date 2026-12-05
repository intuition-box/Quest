import { QuestRanking } from '@components/quest/QuestRanking'
import { StakeDistribution } from '@components/vote/StakeDistribution'
import { useQuestTriples } from '@lib/hooks/useQuestTriples'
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
  // `id` is the quest atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams()
  const { triplesData, loading, error } = useQuestTriples({
    questId: id,
    userAddress,
  })

  if (loading) {
    return <div className="p-4">Loading entries…</div>
  }

  if (error) {
    return (
      <div className="p-4 text-ib-red">
        Entries couldn’t be loaded: {String(error)}
      </div>
    )
  }

  if (!triplesData?.triples.length) {
    return (
      <div className="p-4 text-white/50">
        No entries to vote on for this quest yet.
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6 mt-2">
      <QuestRanking questId={id ?? ''} triplesData={triplesData} />
      <StakeDistribution triplesData={triplesData} userAddress={userAddress} />
    </div>
  )
}
