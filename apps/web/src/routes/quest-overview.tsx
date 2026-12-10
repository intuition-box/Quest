import { Suspense, useState } from "react";
import { Link, useOutletContext, useParams } from "react-router";

import { buttonVariants } from "@waveso/ui/button";
import { Skeleton } from "@waveso/ui/skeleton";

import { ActivityFeed } from "@/activity/activity-feed";
import { Countdown } from "@/quests/countdown";
import { ProposalSupport } from "@/quests/proposal-support";
import { QuestParticipation } from "@/quests/quest-participation";
import { QuestPhaseNote } from "@/quests/quest-phase-note";
import { QuestRecap } from "@/quests/quest-recap";
import { questReward } from "@/quests/reward";
import { SimpleQuestInfo } from "@/quests/simple-quest-info";
import { SubmitEntry } from "@/quests/submit-entry";
import { useQuestTriples } from "@/quests/use-quest-triples";
import { questSchedule, useQuestAtom } from "@/quests/use-quests";
import { StakeDistribution } from "@/voting/stake-distribution";

const STATUS_LINE = {
  proposed: "Proposal: not scheduled yet. Support it below.",
  upcoming: "Scheduled: entries open when the quest starts.",
  ongoing: "Live: entries are open.",
  past: "Ended: entries and voting are closed.",
} as const;

type QuestContext = {
  userAddress: string;
};

export default function Overview() {
  // `id` is the quest atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams();
  const { userAddress } = useOutletContext<QuestContext>();
  const [isExpanded, setIsExpanded] = useState(false);

  const { atom, ipfs } = useQuestAtom(id);
  // re-evaluated when the countdown ends, so the page flips to "live"
  const [, setTick] = useState(0);
  const { status, start, end, timeZone } = questSchedule(
    atom?.as_subject_triples,
  );
  const { triplesData, loading, error } = useQuestTriples({
    questId: id || "",
    userAddress,
  });

  if (!id) {
    return <div className="p-4">Missing quest id</div>;
  }

  if (loading) {
    return <div className="p-4">Loading entries…</div>;
  }

  if (error) {
    return (
      <div className="p-4 text-danger">
        Entries couldn’t be loaded: {String(error)}
      </div>
    );
  }

  // Take only first 3 triples
  const previewTriplesData = triplesData
    ? {
        ...triplesData,
        triples: triplesData.triples.slice(0, 3),
      }
    : undefined;

  return (
    <div className="w-full space-y-8">
      {/* Quest Preview */}
      <section className="w-full rounded-lg border border-edge bg-surface p-4 text-contrast shadow sm:p-6">
        <Suspense
          fallback={
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="space-y-4">
                  <Skeleton className="h-10 w-150" />
                  <Skeleton className="h-6 w-100" />
                  <Skeleton className="h-6 w-75" />
                </div>
                <Skeleton className="h-12 w-40" />
              </div>
              <div className="flex justify-end">
                <Skeleton className="h-10 w-32" />
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            <SimpleQuestInfo
              questId={id}
              isExpanded={isExpanded}
              onToggle={() => setIsExpanded(!isExpanded)}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">
                {STATUS_LINE[status]}
                {status === "ongoing" && timeZone === "UTC" && start && end && (
                  <>
                    {" "}
                    <QuestPhaseNote start={start} end={end} />
                  </>
                )}
              </p>
              <div className="flex items-center gap-5">
                {ipfs?.url && (
                  <a
                    href={ipfs.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-contrast hover:text-contrast"
                  >
                    Read the brief ↗
                  </a>
                )}
                <Link
                  to="../details"
                  relative="path"
                  className="text-primary hover:text-primary/80"
                >
                  Full details →
                </Link>
              </div>
            </div>
          </div>
        </Suspense>
      </section>

      {/* an ended quest: its results, right under the quest itself */}
      {status === "past" && end && (
        <QuestRecap
          questId={id}
          start={start ?? null}
          end={end}
          timeZone={timeZone}
          reward={questReward(atom?.as_subject_triples)}
        />
      )}

      {status === "upcoming" && start && (
        <section className="relative isolate overflow-hidden rounded-lg border border-primary/25 bg-surface p-4 shadow sm:p-6">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 -z-10 h-72 w-72 rounded-full bg-primary/15 blur-3xl"
          />
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 className="text-xl font-semibold text-contrast">
              Entries open in
            </h2>
            <p className="text-sm text-muted">
              {start.toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
              {", "}
              {start.toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
          <div className="mt-5">
            <Countdown target={start} onDone={() => setTick((t) => t + 1)} />
          </div>
          <p className="mt-4 text-sm text-muted">
            Read the brief now and get ready: you can submit your entry as soon
            as the quest starts.
          </p>
        </section>
      )}

      {status === "proposed" && (
        <section className="rounded-lg border border-primary/25 bg-surface p-4 shadow sm:p-6">
          <ProposalSupport questId={id} userAddress={userAddress} />
        </section>
      )}

      {status === "ongoing" && atom && (
        <section className="rounded-lg border border-primary/25 bg-surface p-4 shadow sm:p-6">
          <SubmitEntry
            questId={id}
            questName={atom.label || ipfs?.name || "this quest"}
          />
        </section>
      )}

      {/* Vote Preview (a proposal has no entries yet; an ended quest shows its results above) */}
      {status !== "proposed" && status !== "past" && (
        <section className="rounded-lg border border-edge bg-surface p-4 text-contrast shadow sm:p-6">
          <Suspense
            fallback={
              <div className="space-y-8">
                <div className="mb-8 flex items-center justify-between">
                  <div className="flex items-center gap-6">
                    <Skeleton className="h-16 w-64" />
                    <Skeleton className="h-16 w-48" />
                  </div>
                  <Skeleton className="h-16 w-48" />
                </div>

                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="space-y-8 rounded-lg border border-edge bg-surface p-8"
                  >
                    <div className="flex items-center justify-between">
                      <div className="mr-8 flex-1 space-y-6">
                        <Skeleton className="h-12 w-full max-w-4xl" />
                        <div className="flex gap-6">
                          <Skeleton className="h-8 w-48" />
                          <Skeleton className="h-8 w-48" />
                          <Skeleton className="h-8 w-48" />
                        </div>
                      </div>
                      <div className="flex gap-6">
                        <Skeleton className="h-16 w-48" />
                        <Skeleton className="h-16 w-48" />
                      </div>
                    </div>
                    <Skeleton className="h-12 w-full" />
                  </div>
                ))}
              </div>
            }
          >
            <div className="overview-preview [&_.drag-handle]:hidden [&_.flex-1]:h-auto! [&_.max-w-4xl]:min-h-0! [&_.mr-4:has(>span)]:hidden [&_.pl-8]:pl-0! [&_.relative]:min-h-0! [&_.sticky]:hidden [&_select]:hidden [&>div]:h-auto [&>div]:min-h-0!">
              <h2 className="mb-6 text-xl font-bold">Top entries</h2>
              {previewTriplesData?.triples.length ? (
                <StakeDistribution
                  triplesData={previewTriplesData}
                  userAddress={userAddress}
                />
              ) : (
                <div className="py-8 text-center text-muted">
                  No entries for this quest yet.
                </div>
              )}
              <div className="mt-6 flex justify-center">
                <Link
                  to={`/app/quest/${id}/vote`}
                  className={buttonVariants({ variant: "secondary" })}
                >
                  See all entries
                </Link>
              </div>
            </div>
          </Suspense>
        </section>
      )}

      {/* a running or ended quest: its participation. An ended quest shows no log here, it stays in the Activity tab */}
      {(status === "past" || status === "ongoing") && start && end && (
        <QuestParticipation
          questId={id}
          start={start}
          end={end}
          timeZone={timeZone}
        />
      )}

      {/* Activity Log Preview */}
      {status !== "past" && (
        <section className="rounded-lg border border-edge bg-surface text-contrast shadow">
          <div className="p-4 sm:p-6">
            <Suspense
              fallback={
                <div className="space-y-6">
                  <Skeleton className="mb-8 h-10 w-48" />
                  <div className="space-y-6">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="flex items-start gap-4">
                        <Skeleton className="h-12 w-12 rounded-full" />
                        <div className="flex-1 space-y-3">
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-4 w-3/4" />
                        </div>
                        <Skeleton className="h-6 w-24" />
                      </div>
                    ))}
                  </div>
                </div>
              }
            >
              <ActivityFeed
                questId={id}
                compact
                limit={5}
                title="Activity Log"
              />
              <div className="mt-3 text-right">
                <Link
                  to="../activity"
                  relative="path"
                  className="text-sm text-primary hover:text-primary/80"
                >
                  See full activity log →
                </Link>
              </div>
            </Suspense>
          </div>
        </section>
      )}
    </div>
  );
}
