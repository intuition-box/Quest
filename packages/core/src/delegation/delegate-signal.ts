import type { Address } from "viem";

import {
  scoreStandings,
  wei,
  type StandingsTriple,
} from "../quests/score-standings";

/**
 * The signal on a delegate (ADR 0021, spec/plan/profile.md "Decided" 2): how a
 * delegate voted on the last 5 ended quests, read at each quest's snapshot
 * block (the end of the quest, as the resolution script reads it, ADR 0022),
 * because positions stay open after the end by design.
 *
 * - The quests are the 5 newest ended ones; a quest the delegate did not vote
 *   on stays in the list, with no position.
 * - Its split on a quest is every entry it holds a position on, FOR and
 *   AGAINST alike and on equal footing, each with its percent of its whole
 *   stake on the quest (FOR + AGAINST, the base the standings normalise on).
 * - "Top 3" is the standings of lib/quest/score-standings.ts at the snapshot,
 *   from the members' positions then: an entry is marked when it shares in
 *   the reward.
 */

/** Ended quests shown per delegate. */
export const SIGNAL_QUESTS = 5;

export type SignalQuest = { id: string; title: string };
export type SignalTriple = StandingsTriple & { object_id: string };

/** One position of the delegate on a quest: an entry on one side, FOR and AGAINST given the same weight. */
export type SignalPosition = {
  entryId: string;
  label: string;
  side: "for" | "against";
  /** Whole percent of the delegate's stake on the quest; the positions of a quest sum to 100. */
  percent: number;
  /** The entry shares in the reward at the quest's standings at the snapshot. */
  top3: boolean;
};

export type QuestVote = {
  questId: string;
  title: string;
  /** Every position held at the quest's snapshot, in entry order, FOR before AGAINST; empty when it did not vote. */
  positions: SignalPosition[];
};

export type DelegateSignal = {
  delegate: Address;
  /** One per ended quest, newest first. */
  votes: QuestVote[];
  /** Quests of `votes` the delegate held a position on. */
  voted: number;
};

/** What a quest's snapshot gives the signal: the members then, and the entries' triples with the positions then. */
export type SignalQuestData = {
  quest: SignalQuest;
  members: readonly string[];
  triples: readonly SignalTriple[];
};

/** The newest ended quests, `count` at most. */
export function lastEndedQuests<
  Q extends { id: string; title: string; status: string; endDate: string },
>(quests: readonly Q[], count = SIGNAL_QUESTS): SignalQuest[] {
  return quests
    .filter((q) => q.status === "past" && q.endDate !== "")
    .sort((a, b) => Date.parse(b.endDate) - Date.parse(a.endDate))
    .slice(0, count)
    .map((q) => ({ id: q.id, title: q.title }));
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whole percents of `stakes` that sum to 100 (largest remainder), in the order given. */
function percentsOf(stakes: readonly bigint[]): number[] {
  const total = stakes.reduce((a, b) => a + b, 0n);
  const floors = stakes.map((s) => Number((s * 100n) / total));
  const order = stakes
    .map((s, i) => ({ i, rest: (s * 100n) % total }))
    .sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (let k = 0; k < 100 - floors.reduce((a, b) => a + b, 0); k++)
    floors[order[k].i] += 1;
  return floors;
}

/** Pure: the signals of `delegates` from each quest's snapshot data. */
export function delegateSignals({
  delegates,
  questData,
}: {
  delegates: readonly Address[];
  questData: readonly SignalQuestData[];
}): DelegateSignal[] {
  const perQuest = questData.map(({ quest, members, triples }) => {
    const isMember = (account: string) => members.some((m) => same(m, account));
    const { standings } = scoreStandings(
      triples.map((t) => ({
        ...t,
        positions: t.positions.filter((p) => isMember(p.account_id)),
        counter_positions: t.counter_positions.filter((p) =>
          isMember(p.account_id),
        ),
      })),
    );
    return {
      quest,
      triples,
      winners: new Set(
        standings.filter((s) => s.split > 0).map((s) => s.entryId),
      ),
    };
  });

  return delegates.map((delegate) => {
    const votes = perQuest.map(({ quest, triples, winners }): QuestVote => {
      const held: Array<{
        entryId: string;
        label: string;
        side: "for" | "against";
        stake: bigint;
      }> = [];
      for (const t of triples) {
        const entryId = t.subject?.term_id ?? "";
        const label = t.subject?.label ?? "Untitled entry";
        const forStake = t.positions
          .filter((p) => same(p.account_id, delegate))
          .reduce((s, p) => s + wei(p.shares, t.term), 0n);
        const against = t.counter_positions
          .filter((p) => same(p.account_id, delegate))
          .reduce((s, p) => s + wei(p.shares, t.counter_term), 0n);
        if (forStake > 0n)
          held.push({ entryId, label, side: "for", stake: forStake });
        if (against > 0n)
          held.push({ entryId, label, side: "against", stake: against });
      }
      const percents =
        held.length > 0 ? percentsOf(held.map((h) => h.stake)) : [];
      return {
        questId: quest.id,
        title: quest.title,
        positions: held.map((h, i) => ({
          entryId: h.entryId,
          label: h.label,
          side: h.side,
          percent: percents[i],
          top3: winners.has(h.entryId),
        })),
      };
    });
    return {
      delegate,
      votes,
      voted: votes.filter((v) => v.positions.length > 0).length,
    };
  });
}
