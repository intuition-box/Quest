import { ActivityFeed } from "@/activity/activity-feed";

/** Live activity across every quest. */
export default function AllActivity() {
  return (
    <div className="w-full py-6">
      <p className="mb-5 max-w-prose text-sm text-muted">
        Submissions, votes and withdrawals across all quests, as they happen
        on-chain.
      </p>
      <div className="rounded-lg border border-edge bg-surface p-5 md:p-6">
        <ActivityFeed title="Activity across all quests" limit={100} />
      </div>
    </div>
  );
}
