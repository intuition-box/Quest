import { ActivityFeed } from '@components/activity/ActivityFeed'

/** Live activity across every BuildProof hackathon. */
export default function AllActivity() {
  return (
    <div className="w-full py-6">
      <p className="mb-5 max-w-[65ch] text-sm text-white/60">
        Submissions, votes and withdrawals across all hackathons, as they
        happen on-chain.
      </p>
      <div className="rounded-2xl border border-white/10 bg-[#121214] p-5 md:p-6">
        <ActivityFeed title="Activity across all hackathons" limit={100} />
      </div>
    </div>
  )
}
