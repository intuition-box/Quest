import { Link } from "react-router";

import { wholePercents } from "@intuition-box/core/quests/score-standings";
import { NoValue } from "@intuition-box/ui/no-value";

import { useQuestOutcome } from "./use-quest-outcome";
import type { QuestStatus } from "./use-quests";

const BARS = ["bg-primary", "bg-primary/60", "bg-primary/30"];
const fmt = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/**
 * Winner split computed from member votes (see lib/quest/standings.ts):
 * top 3 entries share `total` in proportion to their member scores. Live
 * while the quest runs; once it has ended, the votes as they stood at the
 * close (lib/hooks/useQuestOutcome.ts).
 */
export function LiveSplit({
  questId,
  total,
  unit,
  status,
  end,
}: {
  questId: string;
  total: number;
  unit: string;
  status: QuestStatus;
  /** the quest's end: past it, the split is the one at the close */
  end: Date | null;
}) {
  const { standings, memberCount, memberVoters, isLoading, error, source } =
    useQuestOutcome({ questId, end });
  const winners = standings.filter((s) => s.split > 0);
  const percents = wholePercents(winners.map((w) => w.split));
  const final = status === "past";

  if (isLoading)
    return <p className="mt-5 text-sm text-muted">Counting member votes…</p>;
  if (error)
    return (
      <p className="mt-5 text-sm text-danger">Votes couldn’t be counted.</p>
    );

  return (
    <div className="mt-5">
      <p className="text-sm text-muted">
        {final ? "Final split" : "Live split"}: {memberVoters} of {memberCount}{" "}
        members voted. Each member counts once, however much they stake, and the
        top 3 entries share the reward by their share of member votes.
        {final &&
          (source === "snapshot"
            ? " Counted at the close: later changes don’t count."
            : " Counted from current positions, which can still move: the vote at the close couldn’t be read here.")}
      </p>

      {winners.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-edge px-4 py-6 text-center text-sm text-muted">
          {final ? (
            "No member voted on this quest: there is no winner."
          ) : (
            <>
              No member votes yet.{" "}
              <Link
                to="../vote"
                relative="path"
                className="text-primary hover:underline"
              >
                Vote on the entries
              </Link>
            </>
          )}
        </p>
      ) : (
        <>
          <div
            className="mt-4 flex h-3 overflow-hidden rounded-full bg-secondary"
            aria-hidden
          >
            {winners.map((w, i) => (
              <div
                key={w.tripleId}
                className={`${BARS[i]} border-r-2 border-surface last:border-r-0`}
                style={{ width: `${w.split * 100}%` }}
              />
            ))}
          </div>
          <ol className="mt-4 divide-y divide-line">
            {standings.map((s) => {
              const won = s.split > 0;
              return (
                <li
                  key={s.tripleId}
                  className="flex items-center justify-between gap-4 py-2.5"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${won ? BARS[s.rank - 1] : "bg-secondary"}`}
                    />
                    <span
                      className={`truncate ${won ? "text-contrast" : "text-muted"}`}
                    >
                      {s.label}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums">
                    <span
                      className="text-xs text-subtle"
                      title="Member votes (one member = 1)"
                    >
                      {fmt(s.score)} vote{s.score === 1 ? "" : "s"}
                    </span>
                    {won ? (
                      <>
                        <span className="text-contrast">
                          {fmt(total * s.split)}{" "}
                          <span className="text-muted">{unit}</span>
                        </span>
                        <span className="w-10 text-right text-xs text-subtle">
                          {percents[s.rank - 1]}%
                        </span>
                      </>
                    ) : (
                      <span className="w-30 text-right text-xs text-subtle">
                        <NoValue />
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
