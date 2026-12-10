import { describe, expect, it } from "vitest";

import { shareTimeline, type TimelineEvent } from "./share-timeline";

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000b2";
const X = "0x00000000000000000000000000000000000000c3"; // not a member
const start = new Date("2026-11-30T00:00:00Z");
const end = new Date("2026-12-06T23:59:59Z");
const ev = (
  kind: TimelineEvent["kind"],
  iso: string,
  who: string,
  entry: string,
  amount: bigint,
  extra: Partial<TimelineEvent> = {},
): TimelineEvent => ({
  kind,
  at: new Date(iso),
  account: { id: who },
  submission: { id: entry, label: `Entry ${entry}` },
  amount,
  side: "for",
  ...extra,
});

describe("shareTimeline", () => {
  it("replays the members’ shares: one member = 1, divided by the members who voted", () => {
    const t = shareTimeline(
      [
        ev("submitted", "2026-12-01T00:00:00Z", X, "e1", 1n),
        ev("submitted", "2026-12-01T01:00:00Z", X, "e2", 1n),
        ev("voted", "2026-12-02T00:00:00Z", A, "e1", 10n),
        ev("voted", "2026-12-03T00:00:00Z", B, "e1", 5n),
        ev("voted", "2026-12-03T00:00:00Z", B, "e2", 5n),
      ],
      { members: [A, B], start, end },
    );
    expect(t.entries.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(t.points[0]).toMatchObject({
      at: start,
      voters: 0,
      shares: { e1: 0, e2: 0 },
    });
    const afterA = t.points.find(
      (p) => p.at.toISOString() === "2026-12-02T00:00:00.000Z",
    )!;
    expect(afterA.shares).toEqual({ e1: 1, e2: 0 });
    const last = t.points[t.points.length - 1];
    expect(last.at).toEqual(end);
    expect(last.voters).toBe(2);
    expect(last.shares.e1).toBeCloseTo(0.75); // (1 + 0.5) / 2
    expect(last.shares.e2).toBeCloseTo(0.25);
  });

  it("subtracts AGAINST, and a flip moves the whole stake to the other side", () => {
    const t = shareTimeline(
      [
        ev("voted", "2026-12-01T00:00:00Z", A, "e1", 10n),
        ev("flipped", "2026-12-02T00:00:00Z", A, "e1", 10n, {
          side: "against",
          fromSide: "for",
          withdrawnAmount: 9n,
        }),
      ],
      { members: [A], start, end },
    );
    expect(t.points[1].shares.e1).toBe(1);
    expect(t.points[2].shares.e1).toBe(-1);
  });

  it("empties a stake on a withdrawal of nearly all of it, and ignores non-members", () => {
    const t = shareTimeline(
      [
        ev("voted", "2026-12-01T00:00:00Z", A, "e1", 100n),
        ev("voted", "2026-12-01T00:00:00Z", A, "e2", 100n),
        ev("voted", "2026-12-02T00:00:00Z", X, "e2", 1000n),
        ev("withdrew", "2026-12-03T00:00:00Z", A, "e2", 97n),
      ],
      { members: [A], start, end },
    );
    const last = t.points[t.points.length - 1];
    expect(last.shares).toEqual({ e1: 1, e2: 0 });
    // the non-member's stake adds no point
    expect(
      t.points.some((p) => p.at.toISOString() === "2026-12-02T00:00:00.000Z"),
    ).toBe(false);
  });

  it("leaves out what happened after the end", () => {
    const t = shareTimeline(
      [ev("voted", "2026-12-07T00:00:01Z", A, "e1", 10n)],
      { members: [A], start, end },
    );
    expect(t.points).toHaveLength(2);
    expect(t.points[1].voters).toBe(0);
  });

  it("dates each entry from its submission, with a point there even when a non-member submits", () => {
    const t = shareTimeline(
      [
        ev("submitted", "2026-11-30T00:00:00Z", X, "e1", 1n), // before the start
        ev("voted", "2026-12-02T00:00:00Z", A, "e1", 10n),
        ev("submitted", "2026-12-04T00:00:00Z", X, "e2", 1n),
        ev("voted", "2026-12-05T00:00:00Z", B, "e2", 5n),
      ],
      { members: [A, B], start, end },
    );
    expect(t.entries.map((e) => e.since)).toEqual([
      start,
      new Date("2026-12-04T00:00:00Z"),
    ]);
    const born = t.points.find(
      (p) => p.at.toISOString() === "2026-12-04T00:00:00.000Z",
    )!;
    expect(born.shares).toEqual({ e1: 1, e2: 0 });
    expect(born.voters).toBe(1);
  });
});
