import type { ReactNode } from "react";

import { net, resetNet } from "@intuition-box/core/test/fake-network";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { ActivityFeed } from "./activity-feed";

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock(
  "@intuition-box/core/delegation/rpc-client",
  async () => (await import("@/test/delegation-harness")).rpcClientMock,
);
vi.mock(
  "wagmi/actions",
  async () => (await import("@/test/delegation-harness")).wagmiActionsMock,
);
vi.mock(
  "@/intuition/multivault",
  async () => (await import("@/test/delegation-harness")).multivaultMock,
);
// vitest runs without the Remix runtime, whose router context `Link` needs; a plain anchor keeps the link's target
vi.mock("react-router", () => ({
  Link: ({
    to,
    children,
    className,
  }: {
    to: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

// the UI package's barrel pulls Remix-only components from outside the app; the feed uses only its Skeleton
vi.mock("@0xintuition/buildproof_ui", () => ({
  Skeleton: () => <span data-testid="skeleton" />,
}));

/** What the indexer sends to each subscription. */
// typing the empty array: each test fills it with indexer-shaped rows
const rows = vi.hoisted(() => ({ signals: [] as unknown[] }));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: async () => ({ signals: [], triples: [] }),
  gqlSubscribe: (
    query: string,
    _variables: unknown,
    sink: { next: (d: unknown) => void },
  ) => {
    sink.next(
      query.includes("ActivitySignals")
        ? { signals: rows.signals }
        : { triples: [] },
    );
    return () => {};
  },
}));

/** Tx 0x0bc4…5189 on 13579: delegate 0xE596…1AA1 cast five votes for each of two owners on one quest. */
const DELEGATE = "0xE596096F4176b682E300d73963e7B04B383C1AA1";
const TX = "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";
const OWNER_A = {
  id: "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88",
  label: "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88",
  image: null,
};
const OWNER_B = {
  id: "0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551",
  label: "wieedze.eth",
  image: null,
};
const VOTING_A = "0x2c2fD7d0292f0f51138621dF21C2B0ED02743197";
const VOTING_B = "0x1111111111111111111111111111111111111111";

const delegatedRow = (i: number) => {
  const [owner, voting] =
    i % 2 === 0 ? [OWNER_A, VOTING_A] : [OWNER_B, VOTING_B];
  return {
    id: `d-${i}`,
    created_at: "2026-12-06T10:00:00Z",
    transaction_hash: TX,
    delta: "1000000000000000000",
    deposit_id: `d-${i}`,
    redemption_id: null,
    account: { id: voting, label: voting, image: null },
    deposit: { sender_id: voting, receiver_id: owner.id, receiver: owner },
    term: {
      type: i < 8 ? "Triple" : "CounterTriple",
      triple: {
        term_id: `t-${i}`,
        subject: { term_id: `s-${i}`, label: `Entry ${i}`, image: null },
        object: { term_id: "0xquest", label: "Give actionable feedback" },
      },
    },
  };
};

/** An own vote of OWNER_B, not delegated. */
const ownRow = {
  ...delegatedRow(1),
  id: "own-1",
  created_at: "2026-12-06T11:00:00Z",
  transaction_hash: `0x${"11".repeat(32)}`,
  account: OWNER_B,
  deposit: {
    sender_id: OWNER_B.id,
    receiver_id: OWNER_B.id,
    receiver: OWNER_B,
  },
};

beforeEach(() => {
  resetNet(undefined);
  net.txSenders = { [TX]: DELEGATE };
  rows.signals = [
    ownRow,
    ...Array.from({ length: 10 }, (_, i) => delegatedRow(i)),
  ];
});

const renderHistory = (account: string) => {
  const Wrapper = wrapper();
  return render(
    <Wrapper>
      <ActivityFeed title="History" account={account} compact limit={50} />
    </Wrapper>,
  );
};

const chip = (name: string) => screen.getByRole("button", { name });
const castHeading = () => screen.findByText(/cast 2 voices/);

describe("History: one block per delegated cast (ADR 0024)", () => {
  it("shows the ten votes of one transaction as one block naming the delegate, the voices and the owners", async () => {
    renderHistory(OWNER_B.id);
    const heading = await castHeading();
    const block = heading.closest("li");
    if (!block) throw new Error("the cast renders as a list item");
    await waitFor(() =>
      expect(within(block).getByText("0xE596…1AA1")).toBeTruthy(),
    );
    expect(block.textContent).toContain(
      "cast 2 voices in Give actionable feedback",
    );
    expect(block.textContent).toContain("for 0xCd62…ae88, wieedze.eth");
    expect(block.textContent).toContain("10 tTRUST");
    // one block and the own vote: no row per delegated signal
    expect(
      screen.getByRole("list", { name: "History events" }).children,
    ).toHaveLength(2);
  });

  it("opens the detail per owner and entry from a keyboard-reachable disclosure", async () => {
    renderHistory(OWNER_B.id);
    await castHeading();
    const toggle = screen.getByRole("button", { name: /10 votes/ });
    const detail = document.getElementById(
      toggle.getAttribute("aria-controls") ?? "",
    );
    if (!detail) throw new Error("aria-controls names the detail");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(detail.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(detail.hidden).toBe(false);
    const lines = within(detail).getAllByRole("listitem");
    expect(lines).toHaveLength(10);
    expect(lines[0].textContent).toMatch(
      /0xCd62…ae88\s*FOR\s*Entry 0\s*1 tTRUST/,
    );
    expect(lines[9].textContent).toMatch(
      /wieedze\.eth\s*AGAINST\s*Entry 9\s*1 tTRUST/,
    );
  });
});

describe("History: the role chips (ADR 0024)", () => {
  it("defaults to All and filters the one list by role", async () => {
    renderHistory(OWNER_B.id);
    await castHeading();
    expect(chip("All").getAttribute("aria-pressed")).toBe("true");

    const listed = () =>
      [...screen.getByRole("list", { name: "History events" }).children].map(
        (li) => li.textContent ?? "",
      );

    fireEvent.click(chip("My votes"));
    expect(chip("My votes").getAttribute("aria-pressed")).toBe("true");
    expect(chip("All").getAttribute("aria-pressed")).toBe("false");
    expect(listed()).toHaveLength(1);
    expect(listed()[0]).toMatch(/wieedze\.eth voted FOR Entry 1/);

    fireEvent.click(chip("Cast for me"));
    expect(listed()).toHaveLength(1);
    expect(listed()[0]).toContain("cast 2 voices");

    fireEvent.click(chip("Cast for others"));
    expect(
      screen.getByText(
        "No votes cast for others yet. Votes you cast with a delegation show here.",
      ),
    ).toBeTruthy();
  });

  it("lists under Cast for others the casts the profile sent as a delegate", async () => {
    net.redeemedLogs = [{ transactionHash: TX }];
    renderHistory(DELEGATE);
    await castHeading();
    fireEvent.click(chip("Cast for others"));
    expect(screen.getByText(/cast 2 voices/)).toBeTruthy();
    fireEvent.click(chip("Cast for me"));
    expect(
      screen.getByText(
        "No votes cast for you yet. Votes your delegates cast with your voting account show here.",
      ),
    ).toBeTruthy();
  });
});

describe("History: the empty states of All and My votes (ADR 0024)", () => {
  it("says what All and My votes would hold when the wallet has no activity", async () => {
    rows.signals = [];
    renderHistory(OWNER_B.id);
    expect(
      await screen.findByText(
        "No activity yet. Your votes, the votes you cast for others and the ones cast for you will appear here.",
      ),
    ).toBeTruthy();
    fireEvent.click(chip("My votes"));
    expect(
      screen.getByText(
        "No votes of your own yet. Your votes, withdrawals and submissions show here.",
      ),
    ).toBeTruthy();
  });
});

const renderFeed = (props: { title: string; questId?: string }) => {
  const Wrapper = wrapper();
  return render(
    <Wrapper>
      <ActivityFeed {...props} limit={100} />
    </Wrapper>,
  );
};

describe("the Activity feeds: one block per delegated cast, no chips (ADR 0025)", () => {
  it("shows the global feed the cast as one block in its quest, beside the own vote", async () => {
    renderFeed({ title: "Activity across all quests" });
    const block = (await castHeading()).closest("li");
    if (!block) throw new Error("the cast renders as a list item");
    await waitFor(() =>
      expect(within(block).getByText("0xE596…1AA1")).toBeTruthy(),
    );
    expect(block.textContent).toContain(
      "cast 2 voices in Give actionable feedback",
    );
    expect(block.textContent).toContain("for 0xCd62…ae88, wieedze.eth");
    expect(block.textContent).toContain("10 tTRUST");
    const listed = [
      ...screen.getByRole("list", { name: "Activity across all quests events" })
        .children,
    ];
    expect(listed).toHaveLength(2);
    expect(listed[0].textContent).toMatch(
      /wieedze\.eth voted FOR Entry 1 in Give actionable feedback/,
    );
    expect(
      screen
        .getByRole("button", { name: /10 votes/ })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      screen.queryByRole("group", { name: "Filter the History" }),
    ).toBeNull();
  });

  it("drops the quest from the block's header in a quest's feed, as its other rows do", async () => {
    renderFeed({ title: "Activity log", questId: "0xquest" });
    const block = (await castHeading()).closest("li");
    if (!block) throw new Error("the cast renders as a list item");
    await waitFor(() =>
      expect(within(block).getByText("0xE596…1AA1")).toBeTruthy(),
    );
    expect(block.textContent).toMatch(
      /cast 2 voices\s*for 0xCd62…ae88, wieedze\.eth/,
    );
    expect(block.textContent).not.toContain("in Give actionable feedback");
    const listed = [
      ...screen.getByRole("list", { name: "Activity log events" }).children,
    ];
    expect(listed).toHaveLength(2);
    expect(listed[0].textContent).not.toContain("in Give actionable feedback");
    expect(
      screen.queryByRole("group", { name: "Filter the History" }),
    ).toBeNull();
  });

  it('reads "A delegate" when the transaction sender cannot be read', async () => {
    net.txSenders = {};
    renderFeed({ title: "Activity across all quests" });
    expect(await screen.findByText(/A delegate\s+cast 2 voices/)).toBeTruthy();
    expect(screen.queryByText("0xE596…1AA1")).toBeNull();
  });
});
