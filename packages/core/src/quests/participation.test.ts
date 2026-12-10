import { describe, expect, it } from "vitest";

import { participation, type ParticipationEvent } from "./participation";

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000b2";
const ev = (
  kind: ParticipationEvent["kind"],
  iso: string,
  id: string,
): ParticipationEvent => ({ kind, at: new Date(iso), account: { id } });
const session = {
  start: new Date("2026-11-30T00:00:00Z"),
  end: new Date("2026-12-06T23:59:59Z"),
  timeZone: "UTC",
};

describe("participation", () => {
  it("counts entries, applicants and voters, one bucket per day of the session", () => {
    const p = participation(
      [
        ev("submitted", "2026-11-30T10:00:00Z", A),
        ev("submitted", "2026-12-01T10:00:00Z", A),
        ev("submitted", "2026-12-01T11:00:00Z", B),
        ev("voted", "2026-12-01T12:00:00Z", B),
        ev("voted", "2026-12-03T12:00:00Z", B),
        ev("flipped", "2026-12-06T23:00:00Z", A.toLowerCase()),
        ev("withdrew", "2026-12-02T12:00:00Z", A),
      ],
      session,
    );
    expect(p.applications).toBe(3);
    expect(p.applicants).toBe(2);
    expect(p.voters).toBe(2);
    expect(p.days).toHaveLength(7);
    expect(p.days.map((d) => d.submitted)).toEqual([1, 2, 0, 0, 0, 0, 0]);
    expect(p.days.map((d) => d.voted)).toEqual([0, 1, 0, 1, 0, 0, 0]);
    expect(p.days.map((d) => d.flipped)).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(p.days[0].day.toISOString()).toBe("2026-11-30T00:00:00.000Z");
  });

  it("leaves out what happened before the start or after the end", () => {
    const p = participation(
      [
        ev("voted", "2026-11-29T23:59:59Z", A),
        ev("voted", "2026-12-07T00:00:01Z", A),
        ev("submitted", "2026-12-08T00:00:00Z", B),
      ],
      session,
    );
    expect(p).toMatchObject({ applications: 0, applicants: 0, voters: 0 });
    expect(p.days.every((d) => d.voted === 0 && d.submitted === 0)).toBe(true);
  });

  it("counts an account once whatever the case of its address", () => {
    const p = participation(
      [
        ev("voted", "2026-12-01T00:00:00Z", A),
        ev("voted", "2026-12-02T00:00:00Z", A.toLowerCase()),
      ],
      session,
    );
    expect(p.voters).toBe(1);
  });
});
