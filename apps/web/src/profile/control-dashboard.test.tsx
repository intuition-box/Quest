import { MemoryRouter } from "react-router";

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  cleanup,
} from "@testing-library/react";
import { parseEther, type Address, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ControlDashboard } from "./control-dashboard";

vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));
vi.mock("@/components/account", () => ({
  shortAddress: (a: string) => a,
}));

const WALLET: Address = "0x00000000000000000000000000000000000000e0";
const VA: Address = "0x00000000000000000000000000000000000000a1";
const DA: Address = "0x00000000000000000000000000000000000000d1";
const KEY: Address = "0x00000000000000000000000000000000000000c1";
const OTHER: Address = "0x00000000000000000000000000000000000000c2";
const AGENT_KEY: Address = "0x00000000000000000000000000000000000000f1";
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
    fundBudget: vi.fn<() => Promise<void>>(async () => {}),
    withdraw: vi.fn<() => void>(),
    topUpKey: vi.fn<() => void>(),
    setDepositApproval,
  }) as unknown as Props["setup"]; // the fields the cards read

const addAgent = vi.fn<(agent: Address) => Promise<void>>(async () => {});
const declareLost = vi.fn<(remove: Address[]) => Promise<void>>(async () => {});

const securityHook = (kind: string, agentSigns = false) =>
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
              ...(agentSigns
                ? [
                    {
                      address: AGENT_KEY,
                      thisDevice: false,
                      addedAt: 3n,
                      gas: 0n,
                    },
                  ]
                : []),
            ],
      revocable: kind !== "not-set-up",
    },
    isLoading: false,
    error: null,
    revokeEverything: vi.fn<() => void>(),
    resignCandidates: async () => [],
    recover: vi.fn<() => void>(),
    declareLost,
    addAgent,
    resign: vi.fn<() => void>(),
  }) as unknown as Props["security"]; // the fields the cards read

const AGENT_ACCOUNT: Address = "0x00000000000000000000000000000000000000f2";
const NOW = 1_800_000_000n;
const DAY = 86_400n;

type AgentHook = Props["agent"];
type AgentRead = NonNullable<AgentHook["read"]>;

const addSetup = vi.fn<AgentHook["addSetup"]>(async () => {});
const setLimits = vi.fn<AgentHook["setLimits"]>(async () => {});
const stopAgent = vi.fn<AgentHook["stop"]>(async () => {});
const removeAgent = vi.fn<AgentHook["remove"]>(async () => {});

/** The agent hook: `none` before any setup, `set-up` with a ceiling and no limits, `active` with an agent link in force. */
const agentHook = (kind: "none" | "set-up" | "active"): AgentHook => {
  // the cards read the limits, not the signed payloads
  const delegation = {
    hash: h("a"),
  } as AgentRead["links"][number]["delegation"];
  const setup: AgentRead["setup"] = {
    chainId: 13579,
    wallet: WALLET,
    agent: AGENT_KEY,
    account: AGENT_ACCOUNT,
    ceilings: [
      {
        scope: "positions",
        delegation,
        cap: parseEther("5"),
        expiresAt: NOW + 365n * DAY,
      },
    ],
  };
  const read: AgentRead = {
    account: { wallet: WALLET, address: AGENT_ACCOUNT, factoryData: "0x" },
    state: { deployed: kind === "active", isWalletOnly: true },
    isUpgraded: true,
    now: NOW,
    setup: kind === "none" ? null : setup,
    ceilings:
      kind === "none"
        ? []
        : [{ ...setup.ceilings[0], isDisabled: false, spent: parseEther("1") }],
    links:
      kind === "active"
        ? [
            {
              scope: "positions",
              delegation,
              cap: parseEther("2"),
              expiresAt: NOW + 20n * DAY,
              canWithdraw: false,
              isDisabled: false,
              spent: parseEther("0.5"),
            },
          ]
        : [],
    linkCode: kind === "active" ? "quest-agent-link.v1.abc" : null,
    setupCode: kind === "none" ? null : "quest-agent-setup.v1.abc",
    key:
      kind === "none" ? null : { balance: parseEther("0.25"), transactions: 7 },
  };
  return {
    read,
    isLoading: false,
    error: null,
    addSetup,
    setLimits,
    stop: stopAgent,
    remove: removeAgent,
  };
};

const render_ = ({
  ready = true,
  recovery = "healthy",
  loading = false,
  approved = true,
  agent = "none" as "none" | "set-up" | "active",
  agentSigns = false,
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
            : securityHook(recovery, agentSigns)
        }
        agent={agentHook(agent)}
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
      "Agent",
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

  it("adds an agent: the prompt for the terminal, then the setup code (ADR 0103)", async () => {
    render_();
    fireEvent.click(
      within(card("Agent")).getByRole("button", {
        name: "Add an agent",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    // the prompt carries what the skill cannot know: the wallet and its agent account
    const prompt = dialog.getByLabelText<HTMLTextAreaElement>("Prompt").value;
    expect(prompt).toContain(
      "https://github.com/intuition-box/dao-agent-skill",
    );
    expect(prompt).toContain(`My wallet: ${WALLET}`);
    expect(prompt).toContain(`My agent delegation account: ${AGENT_ACCOUNT}`);
    expect(prompt).toContain("Never ask me for my private key");
    // the agent opens this page itself when it is done (ADR 0104)
    expect(prompt).toContain(`Quest: ${window.location.origin}`);

    // pasting the code is the way out when the agent cannot open the page
    fireEvent.click(
      dialog.getByRole("button", { name: "My agent could not open this page" }),
    );
    const check = dialog.getByRole("button", { name: "Check the code" });
    expect(check).toHaveProperty("disabled", true);
    fireEvent.change(dialog.getByLabelText("Setup code"), {
      target: { value: "quest-agent-setup.v1.abc" },
    });
    fireEvent.click(check);
    await waitFor(() =>
      expect(addSetup).toHaveBeenCalledWith("quest-agent-setup.v1.abc"),
    );
  });

  it("says why a setup code is refused", async () => {
    addSetup.mockRejectedValueOnce(
      new Error(
        "This setup code is for another wallet than the one connected.",
      ),
    );
    render_();
    fireEvent.click(
      within(card("Agent")).getByRole("button", {
        name: "Add an agent",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(
      dialog.getByRole("button", { name: "My agent could not open this page" }),
    );
    fireEvent.change(dialog.getByLabelText("Setup code"), {
      target: { value: "quest-agent-setup.v1.other" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Check the code" }));
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "This setup code is for another wallet than the one connected.",
    );
  });

  it("asks for limits once set up: the wallet signs them under the ceiling", async () => {
    render_({ agent: "set-up" });
    // set up, and unable to act until limits are signed
    expect(within(card("Agent")).getByText(/no limits in force/)).toBeTruthy();
    // the limits are set in the agent delegation account, not in the agent's card
    const dialog = manage("Agent delegation account");
    expect(
      section(dialog, "Limits in force").getByText("Deposit and withdraw", {
        selector: "dt",
      }).nextElementSibling?.textContent,
    ).toBe("No limits set: the agent cannot use it");
    // 1 of the ceiling's 5 is spent: 4 are left to hand out
    fireEvent.change(dialog.getByLabelText(/^Cap/), { target: { value: "9" } });
    expect(dialog.getByText(/At most 4 t?TRUST/)).toBeTruthy();
    expect(
      dialog.getByRole("button", { name: "Sign the limits" }),
    ).toHaveProperty("disabled", true);

    fireEvent.change(dialog.getByLabelText(/^Cap/), { target: { value: "2" } });
    fireEvent.change(dialog.getByLabelText("Days"), { target: { value: "7" } });
    fireEvent.click(dialog.getByRole("button", { name: "Sign the limits" }));
    await waitFor(() =>
      expect(setLimits).toHaveBeenCalledWith({
        positions: {
          cap: parseEther("2"),
          expiresAt: NOW + 7n * DAY,
          // withdrawals are left out unless the member ticks them
          canWithdraw: false,
        },
      }),
    );
  });

  it("shows an active agent: what its key holds, what it sent, and how to stop it", async () => {
    render_({ agent: "active" });
    const closed = within(card("Agent"));
    const figure = (label: string) =>
      closed.getByText(label, { selector: "dt" }).nextElementSibling
        ?.textContent;
    expect(figure("for its gas")).toMatch(/^0\.25 t?TRUST$/);
    expect(figure("transactions")).toBe("7");
    // no limits here: they are in the agent delegation account
    expect(closed.queryByText("days left")).toBeNull();
    const dialog = manage("Agent");
    expect(detail(dialog, "Agent key")).toBe(AGENT_KEY);
    expect(detail(dialog, "Transactions sent")).toBe("7");
    expect(dialog.queryByText("Give the limits to your agent")).toBeNull();
    expect(
      dialog.queryByRole("button", { name: "Sign the limits" }),
    ).toBeNull();

    // stopping is asked twice
    fireEvent.click(dialog.getByRole("button", { name: "Stop the agent" }));
    expect(stopAgent).not.toHaveBeenCalled();
    fireEvent.click(
      dialog.getByRole("button", { name: "Yes, stop the agent" }),
    );
    await waitFor(() => expect(stopAgent).toHaveBeenCalledOnce());
  });

  it("shows the agent delegation account between the wallet and the agent (ADR 0101)", () => {
    render_({ agent: "active" });
    const closed = within(card("Agent delegation account"));
    expect(closed.getByText(/Only your wallet owns it/)).toBeTruthy();
    const figure = (label: string) =>
      closed.getByText(label, { selector: "dt" }).nextElementSibling
        ?.textContent;
    expect(figure("limit in force")).toBe("1");
    expect(figure("days left")).toBe("20");
    const dialog = manage("Agent delegation account");
    // the limits in force, and the code to hand the agent
    expect(
      section(dialog, "Limits in force").getByText("Deposit and withdraw", {
        selector: "dt",
      }).nextElementSibling?.textContent,
    ).toMatch(/^0\.5 of 2 t?TRUST spent · until .* · deposits only$/);
    expect(
      section(
        dialog,
        "Give the limits to your agent",
      ).getByLabelText<HTMLTextAreaElement>("Prompt").value,
    ).toContain("quest-agent-link.v1.abc");
    expect(
      dialog.getByRole("button", { name: "Sign the new limits" }),
    ).toBeTruthy();
    expect(detail(dialog, "Address")).toContain(AGENT_ACCOUNT);
    expect(detail(dialog, "Owner")).toBe("Your wallet, alone");
    expect(detail(dialog, "On chain")).toBe("Created");
    // the ceiling, not the limits in force
    expect(
      section(dialog, "Ceilings").getByText("Deposit and withdraw", {
        selector: "dt",
      }).nextElementSibling?.textContent,
    ).toMatch(/^1 of 5 t?TRUST spent · until /);
  });

  it("adds the agent as a signer of the delegation account, asked twice (ADR 0105)", async () => {
    render_({ agent: "active" });
    const dialog = manage("Delegation account");
    const mine = section(dialog, "Your agent");
    // what a signer can do is said before the wallet is asked
    expect(
      mine.getByText(/spend your whole voting budget as votes/),
    ).toBeTruthy();
    fireEvent.click(
      mine.getByRole("button", { name: "Add my agent as a signer" }),
    );
    expect(addAgent).not.toHaveBeenCalled();
    fireEvent.click(mine.getByRole("button", { name: "Yes, add my agent" }));
    await waitFor(() => expect(addAgent).toHaveBeenCalledWith(AGENT_KEY));
  });

  it("counts an agent that signs apart from the browser keys, and removes it", async () => {
    render_({ agent: "active", agentSigns: true });
    // two browser keys, the agent and the wallet
    expect(
      within(card("Delegation account")).getByText("Multisig 1 of 4"),
    ).toBeTruthy();
    expect(
      within(card("Browser account")).getByText("keys", { selector: "dt" })
        .nextElementSibling?.textContent,
    ).toBe("2");
    const dialog = manage("Delegation account");
    expect(detail(dialog, "Signers")).toBe(
      "your wallet · 2 browser keys · your agent",
    );
    const mine = section(dialog, "Your agent");
    fireEvent.click(
      mine.getByRole("button", { name: "Remove my agent as a signer" }),
    );
    fireEvent.click(mine.getByRole("button", { name: "Yes, remove my agent" }));
    await waitFor(() => expect(declareLost).toHaveBeenCalledWith([AGENT_KEY]));
  });

  it("offers no signer step without an agent", () => {
    render_();
    const dialog = manage("Delegation account");
    expect(dialog.queryByText("Your agent")).toBeNull();
  });

  it("says the agent delegation account comes with the first limits", () => {
    render_({ agent: "set-up" });
    expect(
      within(card("Agent delegation account")).getByText(
        /signing your agent’s first limits creates it/,
      ),
    ).toBeTruthy();
    cleanup();
    render_();
    // without an agent the account is not shown at all
    expect(
      screen.queryByRole("region", { name: "Agent delegation account" }),
    ).toBeNull();
  });

  it("opens each card’s settings in a modal, one at a time (ADR 0082)", async () => {
    render_();
    expect(screen.queryByRole("dialog")).toBeNull();
    // a modal hides the page behind it: each one is closed before the next card is reached
    const closeDialog = async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Close",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    fireEvent.click(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Top up",
      }),
    ).toBeTruthy();
    await closeDialog();
    fireEvent.click(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: `Declare lost: key ${OTHER}`,
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await closeDialog();
    fireEvent.click(
      within(card("Delegation account")).getByRole("button", {
        name: "Manage Delegation account",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("button", {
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
    expect(emphasis("Agent")).toBe("dim");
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
