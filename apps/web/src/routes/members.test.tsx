import { createRoutesStub } from "react-router";

import { render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import Members from "./members";

const M1: Address = "0xa0a0000000000000000000000000000000000001";
const M2: Address = "0xb0b0000000000000000000000000000000000002";
const NOBODY = { accounts: [], members: [] };

vi.mock("@/lib/auth.server", () => ({ getUser: vi.fn<() => null>() }));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: false, login: () => {} }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }),
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [M1, M2], isLoading: false, error: null }),
}));
vi.mock("@/members/members", () => ({
  useMembershipClaims: () => ({
    data: { triples: [] },
    isLoading: false,
    error: null,
  }),
  useNominate: () => vi.fn<() => Promise<void>>(),
}));
vi.mock("@/intuition/multivault", () => ({
  useProtocolConfig: () => ({ data: undefined }),
}));
vi.mock("@/intuition/indexer", () => ({
  refreshAfterTx: vi.fn<() => Promise<void>>(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
// the nominee list and the picker reach the indexer and the UI kit's barrel; neither is under test here
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: () => null,
}));
vi.mock("@/components/account-picker", async (original) => ({
  ...(await original<typeof import("@/components/account-picker")>()),
  AccountPicker: ({ id }: { id: string }) => <input id={id} />,
}));
vi.mock("@/members/use-people", () => ({
  usePeople: () => ({
    memberCount: 2,
    of: (account: Address) => ({
      account,
      name: account === M1 ? "one.box" : "two.box",
      member: true,
      quests: account === M1 ? 4 : 0,
      reputation: {
        carried: { voices: 0, members: 0 },
        atlas: {
          trust: { accounts: [M2], members: [M2] },
          collaborates: NOBODY,
          follow: NOBODY,
          interacted: NOBODY,
          skills: [],
          tools: [],
        },
        names: {},
      },
    }),
  }),
}));

/** The page as its route renders it, for a visitor with no wallet connected. */
const renderMembers = () => {
  const Stub = createRoutesStub([
    {
      path: "/app/members",
      Component: Members,
      loader: () => ({ userAddress: undefined }),
      // the stub runs the loader before the first render, as a page load would
      HydrateFallback: () => null,
    },
  ]);
  return render(<Stub initialEntries={["/app/members"]} />);
};

describe("Members: each approved member is the onboarding’s delegate card (ADR 0084)", () => {
  it("shows one card per member, with its name, its status and its Atlas stats", async () => {
    renderMembers();
    const list = await screen.findByRole("list", { name: "Approved members" });
    const cards = within(list)
      .getAllByRole("listitem")
      .filter((li) => li.parentElement === list);
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText("one.box")).toBeTruthy();
    expect(within(cards[0]).getByText("Approved")).toBeTruthy();
    expect(within(cards[0]).getByText("trusted by")).toBeTruthy();
    expect(within(cards[0]).getByText(/Voted on 4 quests/)).toBeTruthy();
    expect(within(cards[1]).getByText("two.box")).toBeTruthy();
  });

  it("keeps the nomination form", async () => {
    renderMembers();
    expect(
      await screen.findByRole("heading", { name: "Nominate someone" }),
    ).toBeTruthy();
  });
});
