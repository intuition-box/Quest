import type { ChangeEvent, ReactNode } from "react";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Hex } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MyDelegates } from "./my-delegates";

// the picker searches the indexer; a plain input stands in for it, as the user types an address
vi.mock("@/components/account-picker", () => ({
  AccountPicker: ({
    id,
    value,
    onChange,
  }: {
    id: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <input
      id={id}
      value={value}
      onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
    />
  ),
}));
vi.mock("@/components/account", () => ({
  addressGradient: () => "",
  shortAddress: (a: string) => a,
}));
// the editor links back to the onboarding; no router in these tests
vi.mock("react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));
vi.mock("@/intuition/multivault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/intuition/multivault")>()),
  useProtocolConfig: () => ({ data: undefined }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }),
}));
vi.mock("./use-delegate-reputation", () => ({
  useDelegateReputation: () => ({
    of: () => ({ carried: undefined, atlas: undefined, names: {} }),
    isLoading: false,
  }),
}));
vi.mock("./use-delegate-signals", () => ({
  useDelegateSignals: () => ({ signals: {}, isLoading: false, error: null }),
}));

const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const B = "0xb0b0000000000000000000000000000000000002";
const C = "0xc0c0000000000000000000000000000000000003";
const A = "0xa0a0000000000000000000000000000000000001";
const D = "0xd0d0000000000000000000000000000000000004";

/** The hook with no live delegation: the editor starts empty. */
const hook = {
  collectionId: COLLECTION,
  publisher: null,
  data: {
    kind: "found",
    wallet: A,
    delegations: [],
    totalPerQuest: 0n,
    relays: [],
    voices: [],
  },
  isLoading: false,
  error: null,
  save: vi.fn<() => void>(),
  revoke: vi.fn<() => void>(),
  passOnPlan: () => null,
  passOn: vi.fn<() => void>(),
} as unknown as Parameters<typeof MyDelegates>[0]["hook"]; // the fields the editor reads

/** Picks a Select's option as a pointer does: Base UI selects on the whole press, not on a bare click. */
const pick = (option: HTMLElement) => {
  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.mouseDown(option);
  fireEvent.pointerUp(option, { pointerType: "mouse" });
  fireEvent.mouseUp(option);
  fireEvent.click(option);
};

// picking an account adds it: there is no button to confirm
const add = (address: string) =>
  fireEvent.change(screen.getByLabelText("Add a delegate"), {
    target: { value: address },
  });
const share = (address: string) =>
  screen.getByRole<HTMLInputElement>("slider", {
    name: new RegExp(`^Share of ${address}$`, "i"),
  }); // the row shows the checksummed address

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("MyDelegates: the editor’s rows (PR #21 review, finding 10)", () => {
  it("gives every added row its own key, after a row was removed", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[{ id: QUEST, title: "Quest 1" }]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    add(C);
    // C limited to one quest, B removed: C is again the second row added to a list of one
    fireEvent.click(screen.getAllByLabelText("Quests")[1]);
    pick(await screen.findByRole("option", { name: "Quest 1" }));
    fireEvent.click(screen.getByRole("button", { name: `Remove ${B}` }));
    add(C);
    expect(screen.getAllByLabelText("Quests")).toHaveLength(2);
    expect(
      errors.mock.calls.some((args) =>
        args.some((a) => String(a).includes("same key")),
      ),
    ).toBe(false);
  });

  it("lists two relays of one carrier to one delegate on one domain, each under its own key", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const relay = (n: string, cap: bigint) => ({
      hash: `0x${n.repeat(64)}`,
      carrier: B,
      delegate: C,
      domainId: COLLECTION,
      cap,
    });
    const given = {
      hash: `0x${"a".repeat(64)}`,
      delegate: B,
      domainId: COLLECTION,
      cap: 10n ** 18n,
      tripleId: `0x${"d".repeat(64)}`,
      delegation: {},
      relays: [relay("1", 10n ** 17n), relay("2", 2n * 10n ** 17n)],
    };
    render(
      <MyDelegates
        hook={
          {
            ...hook,
            data: {
              ...hook.data,
              delegations: [given],
              totalPerQuest: given.cap,
            },
          } as typeof hook
        } // a live delegation with two relays
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    expect(screen.getAllByText(/relayed it to/)).toHaveLength(2);
    expect(
      errors.mock.calls.some((args) =>
        args.some((a) => String(a).includes("same key")),
      ),
    ).toBe(false);
  });

  it("after a save stopped midway, keeps the edit, says what landed and what is left, and offers the retry (finding 5)", async () => {
    const save = vi.fn<() => Promise<unknown>>(async () => ({
      kind: "interrupted" as const,
      message: "network down",
      done: 1,
      left: { revoke: 0, sign: 1, revokeRelays: 0, signRelays: 0 },
      rows: [{ delegate: B, percent: 100, domainId: COLLECTION }],
    }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MyDelegates
        hook={{ ...hook, save } as typeof hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    fireEvent.change(screen.getByLabelText(/Total per quest/), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign and publish" }));
    await waitFor(() =>
      expect(
        screen.getAllByText(/Left: 1 delegation\. Retrying runs only these\./)
          .length,
      ).toBeGreaterThan(0),
    );
    expect(screen.getAllByText("Stopped: network down").length).toBeGreaterThan(
      0,
    );
    // the progress dialog stays open on a failure: the retry is behind it
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.getByRole("button", { name: "Retry the remaining steps" }),
    ).toBeTruthy();
    expect(screen.getAllByLabelText("Quests")).toHaveLength(1);
  });

  it("starts over when the connected wallet changes: no row, no stopped save of the previous wallet", async () => {
    const save = vi.fn<() => Promise<unknown>>(async () => ({
      kind: "interrupted" as const,
      message: "network down",
      done: 0,
      left: { revoke: 0, sign: 1, revokeRelays: 0, signRelays: 0 },
      rows: [{ delegate: B, percent: 100, domainId: COLLECTION }],
    }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const props = {
      funded: true,
      quests: [],
      isMember: () => false,
      memberCount: 0,
      signalSource: { quests: [], curveId: "1" },
    };
    // the empty hook with a save that stops: same shape, another mock
    const view = render(
      <MyDelegates hook={{ ...hook, save } as typeof hook} {...props} />,
    );
    // wallet A picks B, saves, and the save stops midway
    add(B);
    fireEvent.change(screen.getByLabelText(/Total per quest/), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign and publish" }));
    await waitFor(() =>
      expect(
        screen.getAllByText("Stopped: network down").length,
      ).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    // the user switches to wallet B, which has no delegation either: the same empty hook, read for B
    const other = {
      ...hook,
      save,
      data: { ...hook.data, wallet: B },
    } as unknown as typeof hook;
    view.rerender(<MyDelegates hook={other} {...props} />);
    expect(screen.queryAllByLabelText("Quests")).toHaveLength(0);
    expect(screen.queryByText(/Stopped: network down/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Retry the remaining steps" }),
    ).toBeNull();
    expect(screen.getByLabelText(/Total per quest/)).toHaveProperty(
      "value",
      "",
    );
  });

  it("refuses the connected wallet as its own delegate, before any save", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Add a delegate"), {
      target: { value: A },
    });
    expect(screen.getByText("You can’t delegate to yourself.")).toBeTruthy();
    expect(screen.queryAllByLabelText("Quests")).toHaveLength(0);
  });

  it("adds a picked account at once and splits the total in equal parts", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    expect(share(B).value).toBe("100");
    add(C);
    expect(share(B).value).toBe("50");
    expect(share(C).value).toBe("50");
    // the field is ready for the next one
    expect(screen.getByLabelText("Add a delegate")).toHaveProperty("value", "");
  });

  it("dilutes the shares already set when another delegate joins, instead of splitting again", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    add(C);
    fireEvent.change(share(B), { target: { value: "80" } });
    add(D);
    // D takes a third; B and C keep 80 / 20 of the rest
    expect(Number(share(D).value)).toBeCloseTo(33.33, 1);
    expect(Number(share(B).value)).toBeGreaterThan(Number(share(D).value));
    expect(Number(share(C).value)).toBeLessThan(Number(share(D).value));
  });

  it("trades the places of two delegates from the handle, each position keeping its share", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    add(C);
    fireEvent.change(share(B), { target: { value: "80" } });
    // C, second at 20 %, moves up with the keyboard
    fireEvent.keyDown(
      screen.getByRole("button", { name: new RegExp(`^Move ${C}`, "i") }),
      { key: "ArrowUp" },
    );
    expect(share(C).value).toBe("80");
    expect(share(B).value).toBe("20");
    const sliders = screen.getAllByRole<HTMLInputElement>("slider");
    expect(sliders[0]).toBe(share(C));
  });

  it("keeps a locked share in place while another one moves, from three delegates", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    add(C);
    // with two delegates there is nothing to lock
    expect(
      screen.queryByRole("button", { name: /^Lock the share/ }),
    ).toBeNull();
    fireEvent.change(share(B), { target: { value: "50" } });
    add(D);
    const before = share(B).value;
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(`^Lock the share of ${B}`, "i"),
      }),
    );
    expect(share(B).disabled).toBe(true);
    fireEvent.change(share(C), { target: { value: "10" } });
    expect(share(B).value).toBe(before);
    expect(
      Number(share(B).value) + Number(share(C).value) + Number(share(D).value),
    ).toBeCloseTo(100, 5);
  });

  it("moves the other share as one is dragged, the whole total always given", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Total per quest/), {
      target: { value: "1" },
    });
    add(B);
    add(C);
    fireEvent.change(share(B), { target: { value: "60" } });
    expect(share(C).value).toBe("40");
    expect(
      screen.getAllByText("0.6 tTRUST per quest", { exact: false }).length,
    ).toBeGreaterThan(0);
    // near a mark the slider takes the mark
    fireEvent.change(share(B), { target: { value: "74" } });
    expect(share(B).value).toBe("75");
    expect(share(C).value).toBe("25");
    expect(share(B).min).toBe("0");
  });

  it("starts from the delegates chosen in the onboarding, in equal parts, the wallet itself left out", () => {
    window.localStorage.setItem(
      "quest:onboarding:delegates",
      JSON.stringify([B, A, C, D]),
    );
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    expect(
      screen.getByText(/you chose while getting started/).textContent,
    ).toContain("These are the 3 delegates");
    expect([B, C, D].map((a) => share(a).value)).toEqual([
      "33.33",
      "33.33",
      "33.34",
    ]);
  });

  it("refuses an account already listed for every quest", () => {
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[]}
        isMember={() => false}
        memberCount={0}
        signalSource={{ quests: [], curveId: "1" }}
      />,
    );
    add(B);
    add(B);
    expect(
      screen.getByText("Already one of your delegates for every quest."),
    ).toBeTruthy();
    expect(screen.getAllByLabelText("Quests")).toHaveLength(1);
  });

  it("after a wallet with a live delegation, shows no row for the next wallet, through its loading (PR #35 review)", () => {
    const given = {
      hash: `0x${"a".repeat(64)}`,
      delegate: B,
      domainId: COLLECTION,
      cap: 10n ** 18n,
      tripleId: `0x${"d".repeat(64)}`,
      delegation: {},
      relays: [],
    };
    const props = {
      funded: true,
      quests: [],
      isMember: () => false,
      memberCount: 0,
      signalSource: { quests: [], curveId: "1" },
    };
    // wallet A delegated to B
    const view = render(
      <MyDelegates
        hook={
          {
            ...hook,
            data: {
              ...hook.data,
              delegations: [given],
              totalPerQuest: given.cap,
            },
          } as unknown as typeof hook
        }
        {...props}
      />, // the empty hook with one live delegation
    );
    expect(screen.getAllByLabelText("Quests")).toHaveLength(1);
    // the wallet switches to B: its delegations load, then none are found
    view.rerender(
      <MyDelegates
        hook={{ ...hook, data: undefined } as typeof hook}
        {...props}
      />,
    ); // loading
    view.rerender(
      <MyDelegates
        hook={
          {
            ...hook,
            data: { ...hook.data, wallet: B },
          } as unknown as typeof hook
        }
        {...props}
      />,
    ); // the empty hook, read for B
    expect(screen.queryAllByLabelText("Quests")).toHaveLength(0);
    expect(screen.getByLabelText(/Total per quest/)).toHaveProperty(
      "value",
      "",
    );
  });
});
