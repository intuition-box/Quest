import { ActivityFeed } from '@components/activity/ActivityFeed'
import { useParams } from '@remix-run/react'

export async function loader() {
  // Parent route handles authentication
  return null
}

/** Live activity log of one quest: submissions, votes, withdrawals. */
export default function QuestActivity() {
  // `$id` = the quest atom's bytes32 term_id
  const { id } = useParams()
  return (
    <div className="w-full rounded-2xl border border-white/10 bg-ib-card p-5 md:p-6">
      <ActivityFeed questId={id} title="Activity log" limit={100} />
    </div>
  )
}
