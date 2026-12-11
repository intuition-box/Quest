import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ScheduleBlockers } from "./schedule-blockers";

const ADMIN = "0x868fE5943fc9F1f515b72601951eFA20B693Daf0";

describe("ScheduleBlockers: another admin’s later schedule still counts (ADR 0075)", () => {
  it("names the admin, the schedule and its date, and asks them to redeem it", () => {
    // 2026-12-20 00:00 UTC
    render(
      <ScheduleBlockers
        blockers={[
          {
            admin: ADMIN,
            schedule: "ends-on",
            seconds: 1_797_724_800,
            tripleId: `0x${"ab".repeat(32)}`,
          },
        ]}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "0x868f…Daf0 still holds an end on Dec 20, 2026: ask them to redeem it.",
    );
  });

  it("shows nothing when no admin holds a later schedule", () => {
    const { container } = render(<ScheduleBlockers blockers={[]} />);
    expect(container.textContent).toBe("");
  });
});
