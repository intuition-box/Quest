import { Link } from "react-router";

import { QUEST_COLLECTION } from "@intuition-box/core/quests/constants";

import { getUser } from "@/lib/auth.server";
import { useAtomIdByLabel } from "@/quests/ontology";
import { useQuestTriples } from "@/quests/use-quest-triples";
import { useQuests } from "@/quests/use-quests";
import { StakeDistribution } from "@/voting/stake-distribution";

import type { Route } from "./+types/proposals";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getUser(request);
  return { userAddress: user?.wallet?.address ?? undefined };
}

/**
 * Vote on quest proposals: every (quest, "best of", "Intuition.box Quest")
 * claim, with the same FOR / AGAINST staking as entries.
 */
export default function Proposals({ loaderData }: Route.ComponentProps) {
  const { userAddress } = loaderData;
  const collection = useAtomIdByLabel(QUEST_COLLECTION);
  const { triplesData, loading, error } = useQuestTriples({
    questId: collection.data ?? undefined,
    userAddress,
  });

  // Scheduled quests are no longer proposals: keep the rest.
  const { quests } = useQuests();
  const scheduled = new Set(
    quests.filter((q) => q.status !== "proposed").map((q) => q.id),
  );
  const proposals = triplesData && {
    ...triplesData,
    triples: triplesData.triples.filter(
      (t) => !scheduled.has(t.subject?.term_id ?? ""),
    ),
  };

  const isLoading = collection.isLoading || (!!collection.data && loading);
  const empty =
    !collection.isLoading && (!collection.data || !proposals?.triples.length);

  return (
    <div className="w-full py-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-white">
            Quest proposals
          </h1>
          <p className="mt-2 max-w-[62ch] text-[15px] leading-relaxed text-ib-text">
            From the third quest on, the community picks what comes next.
            Support the proposals you want to see with FOR, push back with
            AGAINST. The most supported ones get scheduled.
          </p>
        </div>
        <Link
          to="/app/propose"
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85"
        >
          Propose a quest
        </Link>
      </div>

      <div className="mt-8">
        {isLoading ? (
          <p className="text-white/60">Loading proposals…</p>
        ) : collection.error || error ? (
          <p className="text-ib-red">
            Proposals couldn’t be loaded. Check your connection and refresh the
            page.
          </p>
        ) : empty ? (
          <div className="rounded-2xl border border-dashed border-white/10 px-6 py-14 text-center">
            <p className="text-lg font-semibold text-white">No proposals yet</p>
            <p className="mt-1 text-sm text-ib-text">
              Be the first: propose a quest and link its brief.
            </p>
          </div>
        ) : (
          <StakeDistribution
            triplesData={proposals!}
            userAddress={userAddress}
          />
        )}
      </div>
    </div>
  );
}
