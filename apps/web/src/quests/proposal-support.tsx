import { Link } from "react-router";

import { QUEST_COLLECTION } from "@intuition-box/core/quests/constants";

import { StakeDistribution } from "@/voting/stake-distribution";

import { useAtomIdByLabel } from "./ontology";
import { useQuestTriples } from "./use-quest-triples";

/**
 * Stake on a proposal's claim (quest, best of, Intuition.box Quest): FOR to
 * support it as the next quest, AGAINST to push back.
 */
export function ProposalSupport({
  questId,
  userAddress,
}: {
  questId: string;
  userAddress?: string;
}) {
  const collection = useAtomIdByLabel(QUEST_COLLECTION);
  const { triplesData, loading } = useQuestTriples({
    questId: collection.data ?? undefined,
    userAddress,
  });
  const claim = triplesData && {
    ...triplesData,
    triples: triplesData.triples.filter((t) => t.subject?.term_id === questId),
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">
            Support this proposal
          </h2>
          <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-ib-text">
            Stake FOR if you want this to be the next quest, AGAINST if not. The
            most supported proposals get scheduled.
          </p>
        </div>
        <Link
          to="/app/proposals"
          className="text-sm text-ib-brand hover:text-ib-brand/80"
        >
          Compare all proposals →
        </Link>
      </div>
      {/* the vote list is built for a full page: no min-height, pagination or
          sticky backdrop for this single claim */}
      <div className="mt-4 [&_.min-h-screen]:min-h-0! [&_.sticky]:bg-none! [&_.sticky]:pb-0! [&_.text-white\/50.sm\:justify-between]:hidden!">
        {collection.isLoading || loading ? (
          <p className="py-6 text-white/50">Loading…</p>
        ) : claim?.triples.length ? (
          <StakeDistribution triplesData={claim} userAddress={userAddress} />
        ) : (
          <p className="py-6 text-white/50">
            This proposal’s claim couldn’t be found.
          </p>
        )}
      </div>
    </div>
  );
}
