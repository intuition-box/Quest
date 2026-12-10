import { describe, expect, it } from "vitest";

import { DAY, ELAPSED_WIDTH, HOUR, sessionAxis } from "./session-axis";

const start = new Date("2026-12-07T00:00:00Z");
const end = new Date("2026-12-13T23:59:59Z");

describe("sessionAxis", () => {
  it("a running quest: the time so far takes most of the width, the days to come are squeezed", () => {
    const now = new Date("2026-12-08T20:00:00Z");
    const a = sessionAxis({
      start,
      end,
      now,
      firstActivity: new Date("2026-12-08T03:00:00Z"),
    });
    expect(a.skipped).toBe(1);
    expect(a.t0).toBe(start.getTime() + DAY);
    expect(a.squeezed).toBe(true);
    expect(a.frac(a.t0)).toBe(0);
    expect(a.frac(now.getTime())).toBeCloseTo(ELAPSED_WIDTH);
    expect(a.frac(end.getTime())).toBe(1);
    // 20 hours so far: steps of 3 hours, from the start of the day
    expect(a.hourStep).toBe(3);
    expect(a.steps).toHaveLength(7);
    expect(a.steps[1] - a.steps[0]).toBe(3 * HOUR);
    // the days to come: 9 to 13
    expect(a.ahead.map((t) => new Date(t).getUTCDate())).toEqual([
      9, 10, 11, 12, 13,
    ]);
    expect(a.toGo).toBe("6 days to go");
  });

  it("an ended quest: one linear scale over the whole session, cut in days", () => {
    const a = sessionAxis({ start, end, now: end, firstActivity: start });
    expect(a.squeezed).toBe(false);
    expect(a.hourStep).toBeUndefined();
    expect(a.steps).toHaveLength(7);
    expect(a.ahead).toEqual([]);
    expect(a.toGo).toBe("");
    expect(a.frac(start.getTime() + 3.5 * DAY)).toBeCloseTo(0.5, 2);
  });

  it("a quest nearly over is not squeezed: the time so far already takes most of the width", () => {
    const a = sessionAxis({
      start,
      end,
      now: new Date("2026-12-13T12:00:00Z"),
      firstActivity: start,
    });
    expect(a.squeezed).toBe(false);
    expect(a.tDetail).toBe(a.t1);
  });

  it("past a few days the detailed part is cut in days, and the last hours say so", () => {
    const a = sessionAxis({
      start: new Date("2026-12-01T00:00:00Z"),
      end: new Date("2026-12-30T23:59:59Z"),
      now: new Date("2026-12-10T12:00:00Z"),
    });
    expect(a.squeezed).toBe(true);
    expect(a.hourStep).toBeUndefined();
    expect(a.steps).toHaveLength(10);
    const last = sessionAxis({
      start,
      end,
      now: new Date(end.getTime() - 5 * HOUR),
      firstActivity: new Date(end.getTime() - 20 * HOUR),
    });
    expect(last.squeezed).toBe(true);
    expect(last.toGo).toBe("5 h to go");
  });

  it("positions invert: a place on the axis gives back its instant, on both sides of now", () => {
    const now = new Date("2026-12-08T20:00:00Z");
    const a = sessionAxis({
      start,
      end,
      now,
      firstActivity: new Date("2026-12-08T03:00:00Z"),
    });
    for (const t of [a.t0 + 5 * HOUR, now.getTime(), now.getTime() + 2 * DAY])
      expect(a.invert(a.frac(t))).toBeCloseTo(t, -1);
  });

  it("a zoom: one linear scale over the timeframe, steps on round instants, nothing squeezed", () => {
    const from = Date.parse("2026-12-08T19:32:00Z");
    const to = Date.parse("2026-12-08T20:22:00Z");
    const a = sessionAxis({
      start,
      end,
      now: new Date("2026-12-08T21:00:00Z"),
      firstActivity: new Date("2026-12-08T03:00:00Z"),
      view: { from, to },
    });
    expect(a.zoomed).toBe(true);
    expect(a.squeezed).toBe(false);
    expect([a.t0, a.t1]).toEqual([from, to]);
    expect(a.frac(from)).toBe(0);
    expect(a.frac(to)).toBe(1);
    expect(a.frac(from - 10 * 60_000)).toBeLessThan(0); // an instant before the timeframe is off the axis, not clamped
    // 50 minutes: steps of 10 minutes, on the tens
    expect(a.stepMs).toBe(10 * 60_000);
    expect(a.steps.map((t) => new Date(t).getUTCMinutes())).toEqual([
      40, 50, 0, 10, 20,
    ]);
    expect(a.invert(0.5)).toBe((from + to) / 2);
  });
});
