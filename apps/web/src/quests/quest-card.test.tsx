import { render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { QuestCard } from "./quest-card";
import type { Quest } from "./use-quests";

/**
 * A visitor in Paris (UTC+1) sees a timestamp quest's UTC days, and an IPFS
 * quest's local days exactly as before (ADR 0010).
 */

const TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Paris";
});
afterAll(() => {
  process.env.TZ = TZ;
});

const DAY_MONTH = { day: "numeric", month: "short" } as const;

const quest = (q: Partial<Quest>): Quest => ({
  id: `0x${"1".repeat(64)}`,
  title: "Give actionable feedback",
  description: "",
  tags: [],
  reward: "250 USDC",
  imgSrc: "/brand/icon-dark.svg",
  startDate: "",
  endDate: "",
  status: "ongoing",
  createdAt: "2026-12-01T00:00:00Z",
  ...q,
});

describe("QuestCard dates", () => {
  it("shows a timestamp quest on its UTC days: the end second 23:59:59 UTC stays on the last day", () => {
    render(
      <QuestCard
        quest={quest({
          startDate: "2026-12-08T00:00:00.000Z",
          endDate: "2026-12-14T23:59:59.999Z",
          timeZone: "UTC",
        })}
      />,
    );
    const day = (iso: string) =>
      new Date(iso).toLocaleDateString(undefined, {
        ...DAY_MONTH,
        timeZone: "UTC",
      });
    expect(
      screen.getByText(
        `${day("2026-12-08T12:00:00Z")} → ${day("2026-12-14T12:00:00Z")}`,
      ),
    ).toBeTruthy();
    // in Paris local time that end is already the 15th
    expect(new Date("2026-12-14T23:59:59.999Z").getDate()).toBe(15);
  });

  it("shows an IPFS quest in local days, as before", () => {
    const start = new Date(2026, 10, 30).toISOString();
    const end = new Date(2026, 11, 7, 0, 0, 0, -1).toISOString();
    render(<QuestCard quest={quest({ startDate: start, endDate: end })} />);
    const local = (iso: string) =>
      new Date(iso).toLocaleDateString(undefined, DAY_MONTH);
    expect(screen.getByText(`${local(start)} → ${local(end)}`)).toBeTruthy();
    expect(new Date(end).getDate()).toBe(6);
  });
});
