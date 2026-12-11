import { useId, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router";

import { sharesOf } from "@intuition-box/core/intuition/queries";
import { wholePercents } from "@intuition-box/core/quests/score-standings";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";

import { CarriedVoices } from "@/delegation/carried-voices";
import { getUser } from "@/lib/auth.server";
import { useAuth } from "@/lib/use-auth";
import { MemberBreakdown } from "@/quests/member-breakdown";
import { questReward } from "@/quests/reward";
import { useMemberNames } from "@/quests/use-member-names";
import { useQuestOutcome } from "@/quests/use-quest-outcome";
import { useQuestTriples } from "@/quests/use-quest-triples";
import { questSchedule, useQuestAtom } from "@/quests/use-quests";
import { StakeDistribution, type RowStats } from "@/voting/stake-distribution";

import type { Route } from "./+types/quest-vote";

export async function loader({ request }: Route.LoaderArgs) {
  // Anyone can browse submissions and votes; voting itself asks to connect.
  const user = await getUser(request);
  return { userAddress: user?.wallet?.address ?? undefined };
}

type Perspective = "global" | "members" | "mine";

const PERSPECTIVES: { value: Perspective; label: string }[] = [
  { value: "global", label: "Global" },
  { value: "members", label: "Intuition.box members" },
  { value: "mine", label: "My current vote" },
];

const isPerspective = (value: unknown): value is Perspective =>
  PERSPECTIVES.some((p) => p.value === value);

const PLACES = ["1st", "2nd", "3rd"];
const fmtAmount = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Percentages with 2 decimals, rounded toward 0 so the total never exceeds 100. */
const pct = (x: number) => Math.trunc(x * 10000) / 100;

export default function VotePage({ loaderData }: Route.ComponentProps) {
  const { userAddress } = loaderData;
  // `id` is the quest atom term_id (bytes32 hex) — never Number() it
  const { id } = useParams();
  const { triplesData, loading, error } = useQuestTriples({
    questId: id,
    userAddress,
  });
  // an ended quest: same page, read-only, the members' votes as they stood at the close
  const { atom } = useQuestAtom(id);
  const { status, end, timeZone } = questSchedule(atom?.as_subject_triples);
  const closed = status === "past";
  const members = useQuestOutcome({ questId: id, end });
  const nameOf = useMemberNames();
  // what each winning entry gets: its place, its share of the reward and the amount
  const reward = questReward(atom?.as_subject_triples);
  const winners = members.standings.filter((s) => s.split > 0);
  const winnerPercents = wholePercents(winners.map((w) => w.split));
  const prizes = new Map(
    winners.map((w, i) => [
      w.tripleId,
      {
        place: PLACES[i],
        percent: winnerPercents[i],
        amount: reward ? reward.amount * w.split : null,
      },
    ]),
  );
  const { authenticated } = useAuth();
  const perspectiveLabel = useId();
  // your own vote is a perspective once a wallet is connected
  const perspectives = authenticated
    ? PERSPECTIVES
    : PERSPECTIVES.filter((p) => p.value !== "mine");
  const hasVoted = (triplesData?.triples ?? []).some(
    (t) => sharesOf(t.positions) > 0n || sharesOf(t.counter_positions) > 0n,
  );

  // Perspective lives in the URL (?view=members) so it can be linked to.
  const [params, setParams] = useSearchParams();
  // Default: everyone's votes; someone who already voted starts from their own.
  const view = params.get("view");
  const perspective: Perspective =
    view === "members" ||
    view === "global" ||
    (view === "mine" && authenticated)
      ? (view as Perspective)
      : closed
        ? "members" // the ranking that decided the reward
        : authenticated && hasVoted
          ? "mine"
          : "global";
  const setPerspective = (p: Perspective) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("view", p);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  const ranking = useMemo(() => {
    const triples = triplesData?.triples ?? [];
    if (perspective === "members") {
      const stats = new Map<string, RowStats>(
        members.standings.map((s) => [
          s.tripleId,
          {
            tvlFor: s.memberFor,
            tvlAgainst: s.memberAgainst,
            numFor: s.membersFor,
            numAgainst: s.membersAgainst,
          },
        ]),
      );
      const voters = members.memberVoters;
      const preset =
        members.isLoading || !voters
          ? undefined
          : Object.fromEntries(
              members.standings
                .filter((s) => s.net !== 0)
                .map((s) => [s.tripleId, pct(s.net / voters)]),
            );
      return {
        key: "members",
        order: members.standings.map((s) => s.tripleId),
        stats,
        preset,
      };
    }
    if (perspective === "mine") return { key: "mine", order: [] };
    // Global: everyone's net stake, FOR minus AGAINST
    const net = (t: (typeof triples)[number]) =>
      BigInt(t.term?.vaults[0]?.total_assets ?? "0") -
      BigInt(t.counter_term?.vaults[0]?.total_assets ?? "0");
    const order = [...triples]
      .sort((a, b) => (net(b) > net(a) ? 1 : net(b) < net(a) ? -1 : 0))
      .map((t) => t.term_id);
    // everyone's stakes as a share of all the stake on this quest
    const all = triples.reduce(
      (sum, t) =>
        sum +
        BigInt(t.term?.vaults[0]?.total_assets ?? "0") +
        BigInt(t.counter_term?.vaults[0]?.total_assets ?? "0"),
      0n,
    );
    const preset =
      all > 0n
        ? Object.fromEntries(
            triples
              .filter((t) => net(t) !== 0n)
              .map((t) => [
                t.term_id,
                pct(Number((net(t) * 1_000_000n) / all) / 1_000_000),
              ]),
          )
        : {};
    return { key: "global", order, preset };
  }, [
    perspective,
    triplesData,
    members.standings,
    members.memberVoters,
    members.isLoading,
  ]);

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

  if (!triplesData?.triples.length) {
    return (
      <div className="p-4 text-muted">
        No entries to vote on for this quest yet.
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-4">
      {closed && (
        <div
          role="status"
          className="mx-auto w-full max-w-4xl rounded-lg border border-line bg-surface px-4 py-3 text-sm text-muted"
        >
          <span className="font-medium text-contrast">Voting is closed</span>
          {end && (
            <>
              {" "}
              since{" "}
              <span className="font-mono tabular-nums">
                {end.toLocaleDateString(undefined, {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone,
                })}
              </span>
            </>
          )}
          . New stakes no longer count; you can still redeem yours.{" "}
          <Link
            to="../overview"
            relative="path"
            className="text-primary hover:underline"
          >
            See the results
          </Link>
        </div>
      )}
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2 @xl:flex-row @xl:items-center @xl:justify-between">
        <p className="text-sm text-muted">
          {closed ? (
            perspective === "mine" ? (
              "Your stake on this quest, as it stands now."
            ) : perspective === "global" ? (
              "Everyone’s stakes on this quest, as they stand now."
            ) : (
              <>
                How {members.memberVoters} of {members.memberCount} members
                voted, one vote each
                {members.source === "snapshot"
                  ? ", counted at the close"
                  : ", from current positions"}
                . Each card shows the members’ total and how much of their vote
                each member gave it. This ranking decided the{" "}
                <Link
                  to="../overview"
                  relative="path"
                  className="text-primary hover:underline"
                >
                  reward split
                </Link>
                .
              </>
            )
          ) : perspective === "mine" ? (
            "Your current vote. Adjust the sliders and update it."
          ) : perspective === "global" ? (
            "Everyone’s votes, as a starting point: adjust the sliders to make them yours, then vote."
          ) : (
            <>
              How {members.memberVoters} of {members.memberCount} members voted,
              one vote each, as a starting point. This ranking decides the{" "}
              <Link
                to="../details"
                relative="path"
                className="text-primary hover:underline"
              >
                reward split
              </Link>
              .
            </>
          )}
        </p>
        <div className="flex shrink-0 items-center gap-2 text-sm text-muted">
          <span id={perspectiveLabel}>Perspective</span>
          <Select
            items={perspectives}
            value={perspective}
            onValueChange={(next) => {
              if (isPerspective(next)) setPerspective(next);
            }}
          >
            <SelectTrigger size="sm" aria-labelledby={perspectiveLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {perspectives.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <StakeDistribution
        questId={id}
        triplesData={triplesData}
        userAddress={userAddress}
        ranking={ranking}
        closed={closed}
        renderBeside={
          closed && !members.isLoading
            ? (tripleId) => {
                const prize = prizes.get(tripleId);
                return prize ? (
                  <span className="inline-flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                      {prize.place} place
                    </span>
                    {prize.amount !== null && reward && (
                      <span className="font-mono text-base font-semibold text-contrast tabular-nums">
                        {fmtAmount(prize.amount)}{" "}
                        <span className="text-sm font-normal text-muted">
                          {reward.unit}
                        </span>
                      </span>
                    )}
                    <span className="text-muted">
                      {prize.percent}% of the reward
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-subtle">
                    Not in the top 3: no reward
                  </span>
                );
              }
            : undefined
        }
        renderExtra={
          closed && perspective === "members" && !members.isLoading
            ? (tripleId) => (
                <MemberBreakdown
                  votes={members.votes.byEntry.get(tripleId)}
                  nameOf={nameOf}
                />
              )
            : undefined
        }
      />
      {/* the delegate's voices, after its own vote (spec/plan/delegate-phase.md) */}
      {id && authenticated && !closed && (
        <CarriedVoices questId={id} triples={triplesData.triples} />
      )}
    </div>
  );
}
