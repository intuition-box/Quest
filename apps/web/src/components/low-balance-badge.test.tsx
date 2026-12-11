import { MemoryRouter } from "react-router";

import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LowBalanceBadge } from "./low-balance-badge";

const budget = vi.hoisted(() => ({ low: true }));
vi.mock("@/delegation/use-delegation-budget", () => ({
  useDelegationBudget: () => budget,
}));
vi.mock("@/profile/control-dashboard", () => ({
  VOTING_ACCOUNT_ID: "voting-account",
}));

const show = () =>
  render(
    <MemoryRouter>
      <LowBalanceBadge />
    </MemoryRouter>,
  );

afterEach(() => {
  budget.low = true;
});

describe("LowBalanceBadge", () => {
  it("links to the voting account while the budget is low", () => {
    show();
    const link = screen.getByRole("link", { name: "Low delegation budget" });
    expect(link.getAttribute("href")).toBe("/app/profile#voting-account");
  });

  it("shows nothing while the budget covers the casts", () => {
    budget.low = false;
    show();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
