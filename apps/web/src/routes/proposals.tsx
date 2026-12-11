import { Link } from "react-router";

import { QUEST_COLLECTION } from "@intuition-box/core/quests/constants";
import { buttonVariants } from "@waveso/ui/button";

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
      <div className="flex flex-col gap-4 @2xl:flex-row @2xl:items-end @2xl:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-contrast">
            Quest proposals
          </h1>
          <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
            From the third quest on, the community picks what comes next.
            Support the proposals you want to see with FOR, push back with
            AGAINST. The most supported ones get scheduled.
          </p>
        </div>
        <Link
          to="/app/propose"
          className={buttonVariants({ className: "shrink-0" })}
        >
          Propose a quest
        </Link>
      </div>

      <div className="mt-8">
        {isLoading ? (
          <p className="text-muted">Loading proposals…</p>
        ) : collection.error || error ? (
          <p className="text-danger">
            Proposals couldn’t be loaded. Check your connection and refresh the
            page.
          </p>
        ) : empty ? (
          <div className="rounded-lg border border-dashed border-edge px-6 py-14 text-center">
            <p className="text-lg font-semibold text-contrast">
              No proposals yet
            </p>
            <p className="mt-1 text-sm text-muted">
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
