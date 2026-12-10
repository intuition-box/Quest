import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  delegateSignals,
  lastEndedQuests,
  type SignalTriple,
} from "./delegate-signal";

const ONE = (10n ** 18n).toString();
const price = { vaults: [{ current_share_price: ONE }] };
const wei = (n: number) => (BigInt(n) * 10n ** 18n).toString();

const M1: Address = "0x1111111111111111111111111111111111111111"; // a member, also a delegate
const M2: Address = "0x2222222222222222222222222222222222222222"; // a member
const D2: Address = "0x3333333333333333333333333333333333333333"; // a delegate who is not a member

type Stake = Record<string, number>;
/** A "best of" triple of quest `quest` for entry `entry`: FOR and AGAINST stakes by account, at a price of 1. */
const triple = (
  quest: string,
  entry: string,
  forStakes: Stake = {},
  againstStakes: Stake = {},
): SignalTriple => ({
  term_id: `triple-${quest}-${entry}`,
  object_id: quest,
  subject: { term_id: entry, label: `Entry ${entry}` },
  term: price,
  counter_term: price,
  positions: Object.entries(forStakes).map(([account_id, n]) => ({
    account_id,
    shares: wei(n),
  })),
  counter_positions: Object.entries(againstStakes).map(([account_id, n]) => ({
    account_id,
    shares: wei(n),
  })),
});

const quests = [
  { id: "q1", title: "Quest 1" },
  { id: "q2", title: "Quest 2" },
  { id: "q3", title: "Quest 3" },
];

const questData = [
  {
    quest: quests[0],
    // the members at q1's snapshot block
    members: [M1, M2],
    triples: [
      // M1 splits 6/2 over A and B, M2 puts everything on C: scores C 1, A 0.75, B 0.25, D 0 (top 3 = C, A, B)
      triple("q1", "A", { [M1]: 6 }),
      triple("q1", "B", { [M1]: 2 }),
      triple("q1", "C", { [M2]: 4 }),
      triple("q1", "D", { [D2]: 5 }), // a non-member's stake never ranks an entry
    ],
  },
  {
    quest: quests[1],
    members: [M1, M2],
    triples: [triple("q2", "E", { [M2]: 1 })],
  }, // nobody we look at voted
  {
    quest: quests[2],
    members: [M1, M2],
    // M1 backs X with 1 and is against Y with 3: X scores 0.25, Y is floored at 0
    triples: [
      triple("q3", "X", { [M1]: 1 }),
      triple("q3", "Y", {}, { [M1]: 3 }),
    ],
  },
];

describe("delegateSignals: the signal on a delegate at the quests snapshots (ADR 0021)", () => {
  const [s1, s2] = delegateSignals({ delegates: [M1, D2], questData });

  it("lists every entry the delegate holds, in entry order, with its percent of its whole stake on the quest", () => {
    expect(s1.votes[0].positions).toEqual([
      { entryId: "A", label: "Entry A", side: "for", percent: 75, top3: true },
      { entryId: "B", label: "Entry B", side: "for", percent: 25, top3: true },
    ]);
  });

  it("shows FOR and AGAINST alike, AGAINST counting in the total, with no main choice", () => {
    expect(s1.votes[2].positions).toEqual([
      { entryId: "X", label: "Entry X", side: "for", percent: 25, top3: true },
      {
        entryId: "Y",
        label: "Entry Y",
        side: "against",
        percent: 75,
        top3: false,
      },
    ]);
    expect(s1.votes[2]).not.toHaveProperty("choice");
  });

  it("has percents that sum to 100 whatever the rounding", () => {
    const thirds = [
      {
        quest: quests[0],
        members: [],
        triples: [
          triple("q1", "A", { [D2]: 1 }),
          triple("q1", "B", { [D2]: 1 }, {}),
          triple("q1", "C", {}, { [D2]: 1 }),
        ],
      },
    ];
    const [s] = delegateSignals({ delegates: [D2], questData: thirds });
    const percents = s.votes[0].positions.map((p) => p.percent);
    expect(percents.reduce((a, b) => a + b, 0)).toBe(100);
    expect([...percents].sort((a, b) => a - b)).toEqual([33, 33, 34]);
  });

  it("keeps a quest the delegate did not vote on, with no position", () => {
    expect(s1.votes[1]).toEqual({
      questId: "q2",
      title: "Quest 2",
      positions: [],
    });
  });

  it("counts the quests voted on, nothing about the top 3", () => {
    expect(s1.voted).toBe(2);
    expect(s1).not.toHaveProperty("top3");
  });

  it("marks an entry that ended in the top 3 of the member standings at the snapshot, not one outside it", () => {
    // A scores 0.1 against 0.9 + 0.44 for B, 0.33 for C and 0.22 for D: it falls out of the top 3
    const crowded = [
      {
        quest: quests[0],
        members: [M1, M2],
        triples: [
          triple("q1", "A", { [M1]: 1 }),
          triple("q1", "B", { [M1]: 9, [M2]: 4 }),
          triple("q1", "C", { [M2]: 3 }),
          triple("q1", "D", { [M2]: 2 }),
        ],
      },
    ];
    const [s] = delegateSignals({ delegates: [M1], questData: crowded });
    expect(s.votes[0].positions).toEqual([
      { entryId: "A", label: "Entry A", side: "for", percent: 10, top3: false },
      { entryId: "B", label: "Entry B", side: "for", percent: 90, top3: true },
    ]);
  });

  it("reads a non-member delegate the same way, its stake not counting in the standings", () => {
    expect(s2.votes[0].positions).toEqual([
      {
        entryId: "D",
        label: "Entry D",
        side: "for",
        percent: 100,
        top3: false,
      },
    ]);
    expect(s2.voted).toBe(1);
  });

  it("has a position for a delegate whose only stake on a quest is AGAINST", () => {
    const only = [
      {
        quest: quests[2],
        members: [],
        triples: [triple("q3", "Y", {}, { [D2]: 3 })],
      },
    ];
    const [s] = delegateSignals({ delegates: [D2], questData: only });
    expect(s.votes[0].positions).toEqual([
      {
        entryId: "Y",
        label: "Entry Y",
        side: "against",
        percent: 100,
        top3: false,
      },
    ]);
  });

  it("lists FOR then AGAINST when the delegate holds both on one entry", () => {
    const both = [
      {
        quest: quests[0],
        members: [],
        triples: [triple("q1", "A", { [D2]: 3 }, { [D2]: 1 })],
      },
    ];
    const [s] = delegateSignals({ delegates: [D2], questData: both });
    expect(s.votes[0].positions.map((p) => [p.side, p.percent])).toEqual([
      ["for", 75],
      ["against", 25],
    ]);
  });

  it("matches accounts whatever their case", () => {
    const [s] = delegateSignals({
      delegates: [
        M1.toUpperCase().replace(
          "0X",
          "0x",
        ) as Address /* test input: the same address in upper case */,
      ],
      questData: [questData[0]],
    });
    expect(s.votes[0].positions[0].entryId).toBe("A");
  });
});

describe("lastEndedQuests", () => {
  const q = (id: string, status: string, endDate: string) => ({
    id,
    title: id,
    status,
    endDate,
  });
  it("keeps the 5 newest ended quests", () => {
    const all = [
      q("a", "past", "2026-01-10"),
      q("b", "ongoing", "2026-12-30"),
      q("c", "past", "2026-03-01"),
      q("d", "past", "2026-02-01"),
      q("e", "past", "2026-04-01"),
      q("f", "past", "2026-05-01"),
      q("g", "past", "2026-06-01"),
      q("h", "upcoming", ""),
    ];
    expect(lastEndedQuests(all).map((x) => x.id)).toEqual([
      "g",
      "f",
      "e",
      "c",
      "d",
    ]);
  });
});
