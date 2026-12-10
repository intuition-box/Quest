import { describe, expect, it } from "vitest";

import {
  memberVotes,
  scoreStandings,
  type StandingsTriple,
} from "./score-standings";

const E18 = 10n ** 18n;
const price = (p: bigint) => ({ vaults: [{ current_share_price: String(p) }] });
const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";

const entry = (
  id: string,
  pro: Array<[string, bigint]>,
  con: Array<[string, bigint]> = [],
  p = E18,
): StandingsTriple => ({
  term_id: `triple-${id}`,
  subject: { term_id: `entry-${id}`, label: `Entry ${id}` },
  term: price(p),
  counter_term: price(p),
  positions: pro.map(([account_id, shares]) => ({
    account_id,
    shares: String(shares),
  })),
  counter_positions: con.map(([account_id, shares]) => ({
    account_id,
    shares: String(shares),
  })),
});

describe("scoreStandings", () => {
  it("normalises each member to 1, subtracts AGAINST and floors at 0", () => {
    // A: 10 FOR e1, 10 FOR e2, 20 AGAINST e3 (total 40); B: 5 FOR e1 (total 5)
    const { standings, totals } = scoreStandings([
      entry("1", [
        [A, 10n * E18],
        [B, 5n * E18],
      ]),
      entry("2", [[A, 10n * E18]]),
      entry("3", [], [[A, 20n * E18]]),
    ]);
    expect([...totals.values()].filter((v) => v > 0)).toHaveLength(2);
    const [e1, e2, e3] = standings;
    expect(e1.entryId).toBe("entry-1");
    expect(e1.score).toBeCloseTo(1.25);
    expect(e2.score).toBeCloseTo(0.25);
    expect(e3.net).toBeCloseTo(-0.5);
    expect(e3.score).toBe(0);
    expect(e1.split).toBeCloseTo(1.25 / 1.5);
    expect(e2.split).toBeCloseTo(0.25 / 1.5);
    expect(e3.split).toBe(0);
    expect(standings.map((s) => s.rank)).toEqual([1, 2, 3]);
    expect(e1.voters).toBe(2);
    expect(e1.memberFor).toBe(15n * E18);
    expect(e3.memberAgainst).toBe(20n * E18);
    expect(e3.membersAgainst).toBe(1);
  });

  it("reads a stake as shares times the share price", () => {
    const { standings } = scoreStandings([
      entry("1", [[A, 4n * E18]], [], 2n * E18),
    ]);
    expect(standings[0].memberFor).toBe(8n * E18);
    expect(standings[0].score).toBeCloseTo(1);
  });

  it("splits the reward between the top 3 only", () => {
    const { standings } = scoreStandings([
      entry("1", [
        [A, 4n * E18],
        [B, 4n * E18],
      ]),
      entry("2", [[A, 3n * E18]]),
      entry("3", [[A, 2n * E18]]),
      entry("4", [[A, 1n * E18]]),
    ]);
    expect(standings.map((s) => s.split > 0)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(standings.reduce((s, x) => s + x.split, 0)).toBeCloseTo(1);
  });

  it("gives nothing to anyone when no entry has a positive score", () => {
    const { standings } = scoreStandings([entry("1", [], [[A, E18]])]);
    expect(standings[0].split).toBe(0);
  });

  it("has no standing and no stake without entries", () => {
    expect(scoreStandings([])).toEqual({ standings: [], totals: new Map() });
  });
});

describe("memberVotes", () => {
  it("gives each member its signed share per entry, summing to the entry's net", () => {
    // A: 10 FOR e1, 10 FOR e2, 20 AGAINST e3 (total 40); B: 5 FOR e1 (total 5)
    const triples = [
      entry("1", [
        [A, 10n * E18],
        [B, 5n * E18],
      ]),
      entry("2", [[A, 10n * E18]]),
      entry("3", [], [[A, 20n * E18]]),
    ];
    const { byEntry, voters } = memberVotes(triples);
    expect(voters).toEqual([A, B]);
    expect(byEntry.get("triple-1")!.get(A)).toBeCloseTo(0.25);
    expect(byEntry.get("triple-1")!.get(B)).toBeCloseTo(1);
    expect(byEntry.get("triple-2")!.get(A)).toBeCloseTo(0.25);
    expect(byEntry.get("triple-2")!.has(B)).toBe(false);
    expect(byEntry.get("triple-3")!.get(A)).toBeCloseTo(-0.5);
    for (const s of scoreStandings(triples).standings) {
      const sum = [...byEntry.get(s.tripleId)!.values()].reduce(
        (a, b) => a + b,
        0,
      );
      expect(sum).toBeCloseTo(s.net);
    }
  });

  it("leaves out a member with no stake", () => {
    expect(memberVotes([entry("1", [[A, 0n]])]).voters).toEqual([]);
  });
});
