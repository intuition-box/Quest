import { ActivityFeed } from '@components/activity/ActivityFeed'
import { useParams } from '@remix-run/react'

export async function loader() {
  // Parent route handles authentication
  return null
}

/** Live activity log of one hackathon: submissions, votes, withdrawals. */
export default function HackathonActivity() {
  // `$id` = the hackathon atom's bytes32 term_id
  const { id } = useParams()
  return (
    <div className="w-full rounded-2xl border border-white/10 bg-[#121214] p-5 md:p-6">
      <ActivityFeed hackathonId={id} title="Activity log" limit={100} />
    </div>
  )
}
