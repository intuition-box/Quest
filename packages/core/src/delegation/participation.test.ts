// @vitest-environment node
import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import type { GraphqlRequest } from "../quests/schedule";
import {
  delegateSuggestions,
  participationOf,
  participationSuggestions,
  type QuestTermIds,
} from "./participation";

/** Placeholders, never real ids: the app reads them from the enforcer's manifest (ADR 0014). */
const IDS: QuestTermIds = {
  bestOfId: `0x${"B0".repeat(32)}`,
  collectionId: `0x${"C0".repeat(32)}`,
};
const A: Address = "0x538b1A49CdA5f9c9090Ffb78e8690843401B3836";
const B: Address = "0xAD6fF951EEbe2B4b89d47c6979ca3353c6Ac7Bc6";
const C: Address = "0x868fE5943fc9F1f515b72601951eFA20B693Daf0";
const Q1 = `0x${"01".repeat(32)}`;
const Q2 = `0x${"02".repeat(32)}`;
const Q3 = `0x${"03".repeat(32)}`;

type Position = { account: Address; label: string | null; quest: string };

/** The indexer at the network boundary: positions on quest entries, optionally one account's. */
const indexer =
  (
    positions: Position[],
    seen: Array<Record<string, unknown>> = [],
  ): GraphqlRequest =>
  async (_query, variables) => {
    seen.push(variables);
    const where = variables.where as { account_id?: { _eq: string } }; // the document's only optional filter
    return {
      positions: positions
        .filter((p) => !where.account_id || p.account === where.account_id._eq)
        .map((p) => ({
          account_id: p.account,
          account: { label: p.label },
          term: { triple: { object_id: p.quest } },
        })),
    };
  };

const POSITIONS: Position[] = [
  // A: FOR and AGAINST on two entries of Q1, one of Q2 → 2 quests
  { account: A, label: "alice.box", quest: Q1 },
  { account: A, label: "alice.box", quest: Q1 },
  { account: A, label: "alice.box", quest: Q2 },
  // B: Q1, Q2, Q3 → 3 quests
  { account: B, label: null, quest: Q1 },
  { account: B, label: null, quest: Q2 },
  { account: B, label: null, quest: Q3 },
  // C: Q3 → 1 quest
  { account: C, label: "0x868f...Daf0", quest: Q3 },
];

describe("participationSuggestions", () => {
  it("ranks accounts by the number of distinct quests they voted on", async () => {
    expect(await participationSuggestions(indexer(POSITIONS), IDS)).toEqual([
      { account: B, label: null, quests: 3 },
      { account: A, label: "alice.box", quests: 2 },
      { account: C, label: "0x868f...Daf0", quests: 1 },
    ]);
  });

  it("leaves out the owner asking for a delegate", async () => {
    const ranked = await participationSuggestions(indexer(POSITIONS), IDS, {
      exclude: B.toLowerCase() as Address,
    });
    expect(ranked.map((p) => p.account)).toEqual([A, C]);
  });

  it("breaks ties by address", async () => {
    const tie: Position[] = [
      { account: C, label: null, quest: Q1 },
      { account: A, label: null, quest: Q1 },
    ];
    expect(
      (await participationSuggestions(indexer(tie), IDS)).map((p) => p.account),
    ).toEqual([A, C]);
  });

  it("reads held positions on entries of quests in the collection only, matched by term_id, never by label", async () => {
    const seen: Array<Record<string, unknown>> = [];
    await participationSuggestions(indexer([], seen), IDS);
    expect(seen[0].where).toEqual({
      shares: { _gt: "0" },
      term: {
        triple: {
          predicate_id: { _eq: `0x${"b0".repeat(32)}` },
          object: {
            as_subject_triples: {
              predicate_id: { _eq: `0x${"b0".repeat(32)}` },
              object_id: { _eq: `0x${"c0".repeat(32)}` },
            },
          },
        },
      },
    });
  });

  it("rejects a response that is not the positions list", async () => {
    await expect(
      participationSuggestions(
        async () => ({ positions: [{ account_id: "x" }] }),
        IDS,
      ),
    ).rejects.toThrow(ZodError);
  });
});

describe("participationOf", () => {
  it("counts one account’s distinct quests, its checksummed address in the filter", async () => {
    const seen: Array<Record<string, unknown>> = [];
    expect(
      await participationOf(
        indexer(POSITIONS, seen),
        IDS,
        A.toLowerCase() as Address,
      ),
    ).toBe(2);
    expect(seen[0].where).toMatchObject({ account_id: { _eq: A } });
    expect(await participationOf(indexer([]), IDS, A)).toBe(0);
  });
});

describe("delegateSuggestions: approved members first, then participation (ADR 0013)", () => {
  const D = getAddress("0x00000000000000000000000000000000000000d4");
  const participants = [
    { account: B, label: null, quests: 3 },
    { account: A, label: "alice.box", quests: 2 },
    { account: C, label: null, quests: 1 },
  ];

  it("puts every approved member first, most quests first, then the other participants by participation", () => {
    const ranked = delegateSuggestions({ members: [C, D], participants });
    expect(ranked).toEqual([
      { account: C, label: null, quests: 1, member: true },
      { account: D, label: null, quests: 0, member: true },
      { account: B, label: null, quests: 3, member: false },
      { account: A, label: "alice.box", quests: 2, member: false },
    ]);
  });

  it("leaves the owner asking out, members included, and lists each account once whatever its case", () => {
    const ranked = delegateSuggestions({
      members: [A.toLowerCase() as Address, C],
      participants,
      exclude: C.toLowerCase() as Address,
    });
    expect(ranked.map((s) => [s.account, s.member])).toEqual([
      [A, true],
      [B, false],
    ]);
  });

  it("suggests participants alone when there is no member, and members alone when nobody voted yet", () => {
    expect(
      delegateSuggestions({ members: [], participants }).every(
        (s) => !s.member,
      ),
    ).toBe(true);
    expect(delegateSuggestions({ members: [D], participants: [] })).toEqual([
      { account: D, label: null, quests: 0, member: true },
    ]);
  });
});
