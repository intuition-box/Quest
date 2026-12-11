import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { parseEther, type Address, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ControlDashboard } from "./control-dashboard";

// the UI package's barrel pulls Remix-only components from outside the app: plain elements stand in for its modal
vi.mock("@0xintuition/buildproof_ui", () => ({
  Checkbox: () => null,
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  DialogHeader: ({ children }: { children: ReactNode }) => <>{children}</>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({
    children,
    className,
  }: {
    children: ReactNode;
    className?: string;
  }) => <p className={className}>{children}</p>,
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));
vi.mock("@/components/account-picker", () => ({
  addressGradient: () => "",
  shortAddress: (a: string) => a,
}));

const WALLET: Address = "0x00000000000000000000000000000000000000e0";
const VA: Address = "0x00000000000000000000000000000000000000a1";
const DA: Address = "0x00000000000000000000000000000000000000d1";
const KEY: Address = "0x00000000000000000000000000000000000000c1";
const OTHER: Address = "0x00000000000000000000000000000000000000c2";
const h = (n: string): Hex => `0x${n.repeat(64)}`;

type Props = Parameters<typeof ControlDashboard>[0];

const setDepositApproval = vi.fn<(allowed: boolean) => Promise<void>>(
  async () => {},
);

const setupHook = (ready: boolean, approved = true) =>
  ({
    status: {
      kind: "read",
      setup: {
        ready,
        state: {
          votingAccount: VA,
          votingAccountDeployed: true,
          depositApproved: approved,
          budget: parseEther("35"),
          key: KEY,
          keyFloat: parseEther("0.5"),
        },
      },
    },
    fundBudget: vi.fn(async () => {}),
    withdraw: vi.fn(),
    topUpKey: vi.fn(),
    setDepositApproval,
  }) as unknown as Props["setup"]; // the fields the cards read

const securityHook = (kind: string) =>
  ({
    data: {
      recovery:
        kind === "not-set-up"
          ? { kind, manager: { address: DA } }
          : { kind, manager: { address: DA, wallet: WALLET }, key: KEY },
      keys:
        kind === "not-set-up"
          ? []
          : [
              {
                address: KEY,
                thisDevice: kind === "healthy",
                addedAt: 1n,
                gas: 10n ** 18n,
              },
              { address: OTHER, thisDevice: false, addedAt: 2n, gas: 0n },
            ],
      revocable: kind !== "not-set-up",
    },
    isLoading: false,
    error: null,
    revokeEverything: vi.fn(),
    resignCandidates: async () => [],
    recover: vi.fn(),
    declareLost: vi.fn(),
    resign: vi.fn(),
  }) as unknown as Props["security"]; // the fields the cards read

const render_ = ({
  ready = true,
  recovery = "healthy",
  loading = false,
  approved = true,
} = {}) =>
  render(
    <MemoryRouter initialEntries={["/app/profile"]}>
      <ControlDashboard
        wallet={WALLET}
        walletName="zet.box"
        setup={
          loading
            ? ({ status: { kind: "loading" } } as unknown as Props["setup"])
            : setupHook(ready, approved)
        }
        budget={{
          balance: parseEther("35"),
          casts: 70n,
          totalPerQuest: parseEther("0.5"),
          low: false,
        }}
        security={
          loading
            ? ({
                data: undefined,
                isLoading: true,
              } as unknown as Props["security"])
            : securityHook(recovery)
        }
        given={{
          delegations: 6,
          voices: [{ hash: h("a") }, { hash: h("b") }, { hash: h("c") }],
          relays: [{ parent: h("a") }, { parent: h("b") }],
        }}
      />
    </MemoryRouter>,
  );

const card = (title: string) => screen.getByRole("region", { name: title });

/** Opens a card's modal: the dialog, to query. */
const manage = (title: string) => {
  fireEvent.click(
    within(card(title)).getByRole("button", { name: `Manage ${title}` }),
  );
  return within(screen.getByRole("dialog"));
};

/** A modal's section, by its heading. */
const section = (dialog: ReturnType<typeof manage>, name: string) =>
  within(dialog.getByRole("region", { name }));

/** The value next to a label of a modal's Details. */
const detail = (dialog: ReturnType<typeof manage>, label: string) =>
  section(dialog, "Details").getByText(label, { selector: "dt" })
    .nextElementSibling?.textContent;

describe("ControlDashboard: who controls what, one card per account (ADR 0080)", () => {
  it("shows the five accounts and the control between them", () => {
    render_();
    for (const title of [
      "zet.box",
      "Browser account",
      "Agent account",
      "Voting account",
      "Delegation account",
    ])
      expect(card(title)).toBeTruthy();
    expect(
      screen.getByText(
        /Your wallet owns the voting account and signs for the delegation account/,
      ),
    ).toBeTruthy();
    expect(
      within(card("Voting account")).getByText(/^35 t?TRUST$/),
    ).toBeTruthy();
    expect(
      within(card("Delegation account")).getByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent === "2 passed on · 1 you cast yourself",
      ),
    ).toBeTruthy();
  });

  it("greys the agent account, its Add disabled with “Coming soon”", () => {
    render_();
    const add = within(card("Agent account")).getByRole("button", {
      name: "Add",
    });
    expect(add.getAttribute("aria-disabled")).toBe("true");
    // reachable by keyboard, and described by the visible “Coming soon”
    add.focus();
    expect(document.activeElement).toBe(add);
    expect(
      document.getElementById(add.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe("Coming soon");
  });

  it("opens each card’s settings in a modal, one at a time (ADR 0082)", () => {
    render_();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    );
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Top up",
      }),
    ).toBeTruthy();
    fireEvent.click(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: `Declare lost: key ${OTHER}`,
      }),
    ).toBeTruthy();
    fireEvent.click(
      within(card("Delegation account")).getByRole("button", {
        name: "Manage Delegation account",
      }),
    );
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Revoke everything",
      }),
    ).toBeTruthy();
  });

  it("draws the accounts not created yet as not set up", () => {
    render_({ ready: false, recovery: "not-set-up" });
    expect(
      within(card("Delegation account")).getAllByText("Not set up").length,
    ).toBeGreaterThan(0);
    expect(
      within(card("Voting account")).getByText(/Not set up yet/),
    ).toBeTruthy();
  });

  it("flags a browser with no working key, its card opening on the recovery", () => {
    render_({ recovery: "no-key" });
    expect(
      within(card("Browser account")).getByText(
        /No working key in this browser/,
      ),
    ).toBeTruthy();
    expect(
      within(card("Browser account")).getByText("No key in this browser"),
    ).toBeTruthy();
    // the card says “add”, as the modal does (ADR 0088)
    expect(within(card("Browser account")).queryByText(/recover/i)).toBeNull();
    fireEvent.click(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByRole("button", { name: "Add this browser" }),
    ).toBeTruthy();
    // the recovery says it once: the card's note stays on the card
    expect(dialog.queryByText(/No working key in this browser/)).toBeNull();
  });

  it("says when a top-up landed", async () => {
    render_();
    fireEvent.click(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/^Add /), {
      target: { value: "2" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Top up" }));
    expect((await dialog.findByRole("status")).textContent).toBe(
      "Voting account topped up.",
    );
  });

  it("flags a delegation account the wallet no longer signs for", () => {
    render_({ recovery: "taken-over" });
    expect(
      within(card("Delegation account")).getByText(
        /Your wallet no longer signs for this delegation account/,
      ),
    ).toBeTruthy();
  });
});

describe("ControlDashboard: every modal reads the same way (ADR 0087)", () => {
  it("lists the delegation account’s address, signers and threshold under Details", () => {
    render_();
    const dialog = manage("Delegation account");
    expect(
      section(dialog, "Details")
        .getByRole("link", { name: new RegExp(DA) })
        .getAttribute("href"),
    ).toMatch(new RegExp(`/address/${DA}$`));
    expect(detail(dialog, "Signers")).toBe("your wallet · 2 browser keys");
    expect(detail(dialog, "Policy")).toBe(
      "Multisig, 1 of 3: one signature is enough, from any signer.",
    );
  });

  it("puts “Revoke everything” in the delegation account’s danger zone", () => {
    render_();
    const dialog = manage("Delegation account");
    expect(
      section(dialog, "Danger zone").getByRole("button", {
        name: "Revoke everything",
      }),
    ).toBeTruthy();
  });

  it("links to “My delegates” and “Voices I carry” under Go to, closing the modal", () => {
    render_();
    let dialog = manage("Delegation account");
    const delegates = section(dialog, "Go to").getByRole("link", {
      name: "My delegates",
    });
    expect(delegates.getAttribute("href")).toBe(
      "/app/profile?tab=delegates#my-delegates-title",
    );
    fireEvent.click(delegates);
    expect(screen.queryByRole("dialog")).toBeNull();
    dialog = manage("Delegation account");
    const voices = section(dialog, "Go to").getByRole("link", {
      name: "Voices I carry",
    });
    expect(voices.getAttribute("href")).toBe(
      "/app/profile?tab=voices#voices-title",
    );
    fireEvent.click(voices);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("puts “Remove this browser’s key” in the browser account’s danger zone, “Declare lost” on the key it acts on", () => {
    render_();
    const dialog = manage("Browser account");
    expect(
      section(dialog, "Danger zone").getByRole("button", {
        name: "Remove this browser’s key",
      }),
    ).toBeTruthy();
    expect(
      section(dialog, "Browser keys").getByRole("button", {
        name: `Declare lost: key ${OTHER}`,
      }),
    ).toBeTruthy();
    expect(
      section(dialog, "Danger zone").queryByRole("button", {
        name: /^Declare lost/,
      }),
    ).toBeNull();
    expect(detail(dialog, "This browser’s key")).toBe(KEY);
    expect(
      section(dialog, "Top up").getByRole("button", { name: "Top up key" }),
    ).toBeTruthy();
  });

  it("opens a browser with no working key on the recovery, with no danger zone", () => {
    render_({ recovery: "no-key" });
    const dialog = manage("Browser account");
    expect(
      section(dialog, "Add this browser").getByRole("button", {
        name: "Add this browser",
      }),
    ).toBeTruthy();
    expect(dialog.getAllByRole("region")[0].textContent).toMatch(
      /^Add this browser/,
    );
    expect(dialog.queryByRole("region", { name: "Danger zone" })).toBeNull();
  });

  it("lists the voting account’s facts under Details, top-up and withdrawal in their sections, no danger zone", () => {
    render_();
    const dialog = manage("Voting account");
    expect(detail(dialog, "Address")).toMatch(new RegExp(VA));
    expect(detail(dialog, "Budget")).toMatch(/^35 t?TRUST$/);
    expect(detail(dialog, "Casts left")).toBe("70");
    expect(
      section(dialog, "Top up").getByRole("button", { name: "Top up" }),
    ).toBeTruthy();
    expect(
      section(dialog, "Withdraw").getByRole("button", { name: "Withdraw" }),
    ).toBeTruthy();
    expect(dialog.queryByRole("region", { name: "Danger zone" })).toBeNull();
  });

  it("lists the wallet’s name and address under Details", () => {
    render_();
    const dialog = manage("zet.box");
    expect(detail(dialog, "Name")).toBe("zet.box");
    expect(detail(dialog, "Address")).toMatch(new RegExp(WALLET));
  });
});

describe("ControlDashboard: while the accounts are read", () => {
  it("holds each card's place instead of saying it is not set up", () => {
    render_({ loading: true });
    for (const title of [
      "Browser account",
      "Voting account",
      "Delegation account",
    ]) {
      const region = card(title);
      expect(region.getAttribute("aria-busy")).toBe("true");
      expect(within(region).queryByText(/not set up/i)).toBeNull();
      expect(
        within(region).queryByRole("button", { name: `Manage ${title}` }),
      ).toBeNull();
    }
    // the wallet is known from the start: its card is not waiting
    expect(card("zet.box").getAttribute("aria-busy")).toBeNull();
  });

  it("shows the cards' state once read", () => {
    render_();
    expect(card("Voting account").getAttribute("aria-busy")).toBeNull();
    expect(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    ).toBeTruthy();
  });
});

describe("ControlDashboard: the control band follows the pointer (ADR 0097)", () => {
  const emphasis = (title: string) => card(title).getAttribute("data-emphasis");
  /** The pointer enters or leaves a card. */
  const point = (el: HTMLElement, on: boolean) =>
    act(() => {
      el.dispatchEvent(new Event(on ? "pointerenter" : "pointerleave"));
    });

  it("lights only the wallet for the voting account", () => {
    render_();
    point(card("Voting account"), true);
    expect(emphasis("Voting account")).toBe("focus");
    expect(emphasis("zet.box")).toBe("related");
    expect(emphasis("Browser account")).toBe("dim");
    expect(emphasis("Delegation account")).toBe("dim");
    expect(screen.getByText(/Only your wallet controls it/)).toBeTruthy();
  });

  it("lights every account that signs for the delegation account, and says what they can do", () => {
    render_();
    point(card("Delegation account"), true);
    expect(emphasis("zet.box")).toBe("related");
    expect(emphasis("Browser account")).toBe("related");
    expect(emphasis("Agent account")).toBe("dim");
    expect(emphasis("Voting account")).toBe("dim");
    expect(screen.getByText("2 browser keys")).toBeTruthy();
    // a multisig of the wallet and the two keys, where one signature is enough
    expect(screen.getByText("Multisig 1 of 3")).toBeTruthy();
    expect(
      screen.getByText(/needs 1 signature out of its 3 signers/),
    ).toBeTruthy();
    expect(screen.getByText(/it cannot withdraw/)).toBeTruthy();
  });

  it("goes back to the general line when the pointer leaves, and follows the keyboard too", async () => {
    render_();
    point(card("Voting account"), true);
    point(card("Voting account"), false);
    // leaving waits a moment: the time to cross from a card to the band
    expect(emphasis("zet.box")).toBe("related");
    await waitFor(() => expect(emphasis("zet.box")).toBeNull());
    expect(screen.getByText(/Point at an account/)).toBeTruthy();
    fireEvent.focusIn(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    expect(emphasis("Delegation account")).toBe("related");
  });

  it("does not light the wallet for a delegation account it was removed from", () => {
    render_({ recovery: "taken-over" });
    point(card("Delegation account"), true);
    expect(emphasis("zet.box")).toBe("dim");
    expect(emphasis("Browser account")).toBe("related");
  });
});

describe("ControlDashboard: the MultiVault permission (ADR 0100)", () => {
  const point = (el: HTMLElement) =>
    act(() => {
      el.dispatchEvent(new Event("pointerenter"));
    });
  const vault = () =>
    screen.queryByRole("region", { name: "MultiVault permission" });
  const manageVault = () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Manage the MultiVault permission" }),
    );
    return within(screen.getByRole("dialog"));
  };

  it("shows the MultiVault card for the voting account only", () => {
    render_();
    expect(vault()).toBeNull();
    point(card("Voting account"));
    expect(screen.getByText("Deposit only")).toBeTruthy();
    point(card("Delegation account"));
    expect(vault()).toBeNull();
  });

  it("keeps the card while the pointer crosses to the band", async () => {
    render_();
    point(card("Voting account"));
    const band = vault()?.parentElement;
    act(() => {
      card("Voting account").dispatchEvent(new Event("pointerleave"));
      band?.dispatchEvent(new Event("pointerenter"));
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(vault()).not.toBeNull();
  });

  it("removes the permission from its settings, with the wallet, and offers no rotation", async () => {
    render_();
    point(card("Voting account"));
    const dialog = manageVault();
    expect(dialog.queryByText(/rotate/i)).toBeNull();
    setDepositApproval.mockClear();
    await act(async () => {
      fireEvent.click(
        dialog.getByRole("button", { name: "Remove permission" }),
      );
    });
    expect(setDepositApproval).toHaveBeenCalledWith(false);
  });

  it("says deposits are refused once removed, and gives the permission back", async () => {
    render_({ ready: false, approved: false });
    expect(
      within(card("Voting account")).getByText(/no longer lets it deposit/),
    ).toBeTruthy();
    point(card("Voting account"));
    expect(screen.getByText("No permission")).toBeTruthy();
    const dialog = manageVault();
    expect(
      dialog.queryByRole("button", { name: "Remove permission" }),
    ).toBeNull();
    setDepositApproval.mockClear();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Allow deposits" }));
    });
    expect(setDepositApproval).toHaveBeenCalledWith(true);
  });
});
