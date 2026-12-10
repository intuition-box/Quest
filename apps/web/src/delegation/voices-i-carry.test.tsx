import type { RelayChanges } from "@intuition-box/core/delegation/relay-plan";
import { render, screen, within } from "@testing-library/react";
import type { Address, Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { VoicesICarry } from "./voices-i-carry";

vi.mock("@/components/account-picker", () => ({
  addressGradient: () => "",
  shortAddress: (a: string) => a,
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }),
}));

const ME: Address = "0x0000000000000000000000000000000000000e0e";
const A6: Address = "0x0000000000000000000000000000000000000006";
const A7: Address = "0x0000000000000000000000000000000000000007";
const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const NAMES: Record<string, string> = { [A6]: "six.box", [A7]: "seven.box" };
const NOBODY = { accounts: [], members: [] };

// the people behind the cards: one batched read for every wallet in the tree
vi.mock("@/members/use-people", () => ({
  usePeople: () => ({
    memberCount: 3,
    named: (account: Address) => account in NAMES,
    of: (account: Address) => ({
      account,
      name: NAMES[account] ?? account,
      member: account === A7,
      quests: 2,
      reputation: {
        carried: undefined,
        atlas: {
          trust: { accounts: [A6], members: [] },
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

const voice = (n: string, chain: Address[]) => ({
  hash: `0x${n.repeat(64)}`,
  owner: chain[0],
  chain,
  from: chain[chain.length - 2],
  relay: chain.length > 2,
  domainId: COLLECTION,
  cap: 5n * 10n ** 17n,
  budget: 2n * 10n ** 18n,
  leaf: {},
});

const PLAN = { sign: [{}], revoke: [], skipped: [] } as unknown as RelayChanges; // the fields PassOn reads

const renderWith = (
  voices: ReturnType<typeof voice>[],
  passOnPlan: (h: Hex) => RelayChanges | null = () => null,
) =>
  render(
    <VoicesICarry
      hook={
        {
          data: { kind: "found", voices },
          error: null,
        } as unknown as Parameters<typeof VoicesICarry>[0]["hook"]
      } // the fields the list reads
      domainLabel={() => "Every quest"}
      passOnPlan={passOnPlan}
      passOn={vi.fn<(hash: Hex) => Promise<void>>()}
      publisher
    />,
  );

const topCards = () => {
  const top = screen.getByRole("list", { name: "Voices you carry" });
  return within(top)
    .getAllByRole("listitem")
    .filter((li) => li.parentElement === top);
};

describe("VoicesICarry: each person is the onboarding’s delegate card (ADR 0084)", () => {
  it("shows one card per wallet the voices come through, with its name and Atlas stats", () => {
    renderWith([voice("1", [A7, ME])]);
    const [card] = topCards();
    expect(within(card).getByText("seven.box")).toBeTruthy();
    expect(within(card).getByText("Member")).toBeTruthy();
    expect(within(card).getByText("trusted by")).toBeTruthy();
    expect(within(card).getByText(/Voted on 2 quests/)).toBeTruthy();
    // the voice itself, under the person
    expect(within(card).getByText("Every quest")).toBeTruthy();
    expect(within(card).getByText(/^0\.5 /)).toBeTruthy();
  });

  it("keeps “Pass on to my delegates” on the voice, inside its card", () => {
    renderWith([voice("1", [A7, ME])], () => PLAN);
    const [card] = topCards();
    expect(
      within(card).getByRole("button", {
        name: `Pass on to my delegates: ${A7}’s voice`,
      }),
    ).toBeTruthy();
  });
});

describe("VoicesICarry: an unnamed relayed wallet is an address, in mono", () => {
  it("writes the address of a relaying wallet with no name in mono, a name in the sans font", () => {
    const A5: Address = "0x0000000000000000000000000000000000000005";
    renderWith([voice("3", [A5, A7, ME]), voice("2", [A6, A7, ME])]);
    expect(screen.getByRole("link", { name: A5 }).className).toContain(
      "font-mono",
    );
    expect(
      screen.getByRole("link", { name: "six.box" }).className,
    ).not.toContain("font-mono");
  });
});

describe("VoicesICarry: a relayed voice sits under the wallet it comes through (PR #35 review)", () => {
  it("lists account 6’s voice inside account 7’s card, not beside it", () => {
    renderWith([voice("2", [A6, A7, ME]), voice("1", [A7, ME])]);
    const direct = topCards();
    expect(direct).toHaveLength(1);
    expect(within(direct[0]).getByText("seven.box")).toBeTruthy();
    const relayed = within(direct[0]).getByRole("list", {
      name: "Voices relayed by seven.box",
    });
    expect(within(relayed).getByText("six.box")).toBeTruthy();
  });

  it("shows a carrier with no voice of its own as relaying only", () => {
    renderWith([voice("2", [A6, A7, ME])]);
    expect(
      screen.getByText("Relays these voices; no voice of its own to you."),
    ).toBeTruthy();
    expect(
      within(
        screen.getByRole("list", { name: "Voices relayed by seven.box" }),
      ).getByText("six.box"),
    ).toBeTruthy();
  });
});
