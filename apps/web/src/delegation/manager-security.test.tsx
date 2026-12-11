import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { parseEther, type Address, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { BrowserKeys, RevokeEverything } from "./manager-security";
import type { OwnKeyOutcome, ResignCandidate } from "./use-manager-security";

// the UI package's barrel pulls Remix-only components from outside the app; a native checkbox stands in for the kit's
vi.mock("@0xintuition/buildproof_ui", () => ({
  Checkbox: ({
    id,
    checked,
    onCheckedChange,
  }: {
    id: string;
    checked: boolean;
    onCheckedChange: (v: boolean) => void;
  }) => (
    <input
      type="checkbox"
      id={id}
      checked={checked}
      onChange={() => onCheckedChange(!checked)}
    />
  ),
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));

const DA: Address = "0xd0d0000000000000000000000000000000000001";
const LOST: Address = "0xa0a0000000000000000000000000000000000002";
const B: Address = "0xb0b0000000000000000000000000000000000003";
const C: Address = "0xc0c0000000000000000000000000000000000004";

const candidate = (
  hash: Hex,
  delegate: Address,
  recent: boolean,
  // by default what a removed key signed: the delegation account refuses it already
  state: Pick<ResignCandidate, "void" | "signer"> = {
    void: true,
    signer: LOST,
  },
): ResignCandidate => ({
  hash,
  kind: "delegation",
  delegate,
  quest: null,
  cap: parseEther("1"),
  publishedAt: "2026-12-05T10:00:00Z",
  recent,
  ...state,
  // the form passes the publication through untouched: never read here
  publication: {} as ResignCandidate["publication"],
});

const OLD: Hex = `0x${"01".repeat(32)}`;
const NEW: Hex = `0x${"02".repeat(32)}`;

const securityHook = (
  recover = vi.fn(async (_input: unknown) => {}),
  candidates = [candidate(OLD, B, false), candidate(NEW, C, true)],
) =>
  ({
    data: {
      recovery: {
        kind: "no-key",
        manager: { address: DA, wallet: DA, version: 1 },
      },
      keys: [
        {
          address: LOST,
          thisDevice: false,
          addedAt: 12n,
          gas: parseEther("0.5"),
        },
      ],
      revocable: true,
    },
    isLoading: false,
    error: null,
    revokeEverything: vi.fn(),
    resignCandidates: async () => candidates,
    recover,
    declareLost: vi.fn(async () => {}),
    resign: vi.fn(async () => {}),
    removeOwnKey: vi.fn(async (): Promise<OwnKeyOutcome> => ({
      kind: "removed",
      returned: { amount: parseEther("0.9"), hash: "0xbac0" },
    })),
  }) as unknown as Parameters<typeof BrowserKeys>[0]["security"]; // the fields the cards read

describe("BrowserKeys: each key’s gas", () => {
  const withKeys = (keys: unknown[]) => {
    const hook = securityHook();
    return { ...hook, data: { ...hook.data, keys } } as typeof hook;
  };

  it("shows another device’s gas and says only that browser can send it back", () => {
    render(<BrowserKeys security={securityHook()} />);
    const rows = within(screen.getByRole("list", { name: "Browser keys" }));
    expect(rows.getByText(/^0\.5 /)).toBeTruthy();
    expect(
      rows.getByText(
        /Only that browser can send it back, by removing its key\./,
      ),
    ).toBeTruthy();
  });

  it("gives no such hint for this browser’s key, an empty key or an unread balance", () => {
    render(
      <BrowserKeys
        security={withKeys([
          {
            address: LOST,
            thisDevice: true,
            addedAt: 12n,
            gas: parseEther("1"),
          },
          { address: B, thisDevice: false, addedAt: 13n, gas: 0n },
          { address: C, thisDevice: false, addedAt: 14n, gas: null },
        ])}
      />,
    );
    const rows = within(screen.getByRole("list", { name: "Browser keys" }));
    expect(rows.queryByText(/Only that browser/)).toBeNull();
    expect(rows.getByText("Gas not read")).toBeTruthy();
    expect(rows.getByText(/^1 /)).toBeTruthy();
    expect(rows.getByText(/^0 /)).toBeTruthy();
  });
});

describe("ManagerSecurity: the recovery’s tick list (ADR 0057)", () => {
  it("ticks the older delegations, leaves the recent ones unticked with a warning, and re-signs only the ticked", async () => {
    const recover = vi.fn(async (_input: unknown) => {});
    render(<BrowserKeys security={securityHook(recover)} />);
    await screen.findByText("Created recently: check it");
    // the key to remove, unticked, then the two delegations
    expect(
      screen
        .getAllByRole("checkbox")
        .map((b) => (b as HTMLInputElement).checked),
    ).toEqual([false, true, false]); // checkbox inputs

    const key = screen.getByRole("checkbox", {
      name: /^0xa0a0/,
    }) as HTMLInputElement; // a checkbox input
    expect(key.checked).toBe(false);
    fireEvent.click(key);
    fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
    await waitFor(() => expect(recover).toHaveBeenCalled());
    expect(recover.mock.calls[0][0]).toEqual({
      remove: [LOST],
      float: parseEther("1"),
      resign: [OLD],
    });
  });

  describe("when the other key still signs (ADR 0094)", () => {
    // what LOST signed is still accepted: adding a browser voids nothing
    const valid = { void: false, signer: LOST };
    const stillValid = () => [
      candidate(OLD, B, false, valid),
      candidate(NEW, C, true, valid),
    ];
    const add = () =>
      fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));

    it("lists nothing to re-sign and re-signs nothing", async () => {
      const recover = vi.fn<(input: unknown) => Promise<void>>(async () => {});
      render(<BrowserKeys security={securityHook(recover, stillValid())} />);
      await screen.findByRole("group", { name: "Also remove a key" });
      expect(screen.queryByText("Delegations to re-sign")).toBeNull();
      add();
      await waitFor(() => expect(recover).toHaveBeenCalled());
      expect(recover.mock.calls[0][0]).toEqual({
        remove: [],
        float: parseEther("1"),
        resign: [],
      });
    });

    it("lists what a key signed once that key is ticked for removal", async () => {
      const recover = vi.fn<(input: unknown) => Promise<void>>(async () => {});
      render(<BrowserKeys security={securityHook(recover, stillValid())} />);
      const key = await screen.findByRole("checkbox", { name: /^0xa0a0/ });
      expect(screen.queryByText("Delegations to re-sign")).toBeNull();
      fireEvent.click(key);
      expect(screen.getByText("Delegations to re-sign")).toBeTruthy();
      expect(screen.getByText("Created recently: check it")).toBeTruthy();
      add();
      await waitFor(() => expect(recover).toHaveBeenCalled());
      expect(recover.mock.calls[0][0]).toEqual({
        remove: [LOST],
        float: parseEther("1"),
        resign: [OLD],
      });
    });

    it("re-signs nothing when the ticked key is unticked again", async () => {
      const recover = vi.fn<(input: unknown) => Promise<void>>(async () => {});
      render(<BrowserKeys security={securityHook(recover, stillValid())} />);
      const key = await screen.findByRole("checkbox", { name: /^0xa0a0/ });
      fireEvent.click(key);
      expect(screen.getByText("Delegations to re-sign")).toBeTruthy();
      fireEvent.click(key);
      expect(screen.queryByText("Delegations to re-sign")).toBeNull();
      add();
      await waitFor(() => expect(recover).toHaveBeenCalled());
      expect(recover.mock.calls[0][0]).toEqual({
        remove: [],
        float: parseEther("1"),
        resign: [],
      });
    });

    it("still lists a delegation the delegation account already refuses", async () => {
      const mixed = [
        candidate(OLD, B, false, { void: true, signer: null }),
        candidate(NEW, C, false, valid),
      ];
      render(<BrowserKeys security={securityHook(undefined, mixed)} />);
      const list = within(
        await screen.findByRole("group", { name: "Delegations to re-sign" }),
      );
      expect(list.getAllByRole("checkbox")).toHaveLength(1);
    });
  });

  it("names no wallet popup in the recovery, and says so once it succeeded", async () => {
    render(<BrowserKeys security={securityHook()} />);
    await screen.findByText("Created recently: check it");
    expect(screen.queryByText(/popup/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
    expect(screen.queryByText(/popup/i)).toBeNull(); // the steps, while the transactions run
    expect((await screen.findByRole("status")).textContent).toMatch(/^Added: /);
    expect(
      screen.queryByRole("button", { name: "Add this browser" }),
    ).toBeNull();
  });

  it("asks before revoking everything, and says what stops", async () => {
    const hook = securityHook();
    const { rerender } = render(<RevokeEverything security={hook} />);
    expect(
      screen.getByText(
        /every delegation you gave and the voices[\s\S]*entrusted to you stop/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /a lost or stolen browser key is answered by “Declare lost”/,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Revoke everything" }));
    expect(hook.revokeEverything).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", {
      name: "Yes, revoke everything",
    });
    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(hook.revokeEverything).toHaveBeenCalled());
    // the hook's data refreshed: nothing linked any more
    rerender(
      <RevokeEverything
        security={
          {
            ...hook,
            data: hook.data && { ...hook.data, revocable: false },
          } as typeof hook
        }
      />,
    ); // the same hook, refreshed
    await screen.findByText(
      "Revoked: your delegations and the voices entrusted to you no longer count.",
    );
  });
});

describe("BrowserKeys: declare another device’s key lost (ADR 0081)", () => {
  const healthy = () => {
    const hook = securityHook();
    return {
      ...hook,
      data: {
        ...hook.data,
        recovery: {
          kind: "healthy",
          manager: { address: DA, wallet: DA, version: 1 },
          key: C,
        },
        keys: [
          {
            address: C,
            thisDevice: true,
            addedAt: 10n,
            gas: parseEther("0.5"),
          },
          {
            address: LOST,
            thisDevice: false,
            addedAt: 12n,
            gas: parseEther("0.5"),
          },
        ],
      },
    } as typeof hook; // the same hook, from a browser that keeps its key
  };

  it("offers it on another device’s key only, asks first, then lists what to re-sign and re-signs the ticked", async () => {
    const hook = healthy();
    render(<BrowserKeys security={hook} />);
    expect(
      screen.getAllByRole("button", { name: /^Declare lost: key / }),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: `Declare lost: key ${LOST}` }),
    );
    expect(hook.declareLost).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Yes, declare it lost" }),
    );
    await waitFor(() => expect(hook.declareLost).toHaveBeenCalledWith([LOST]));
    await screen.findByText("Created recently: check it");
    fireEvent.click(screen.getByRole("button", { name: "Re-sign 1 ticked" }));
    await waitFor(() => expect(hook.resign).toHaveBeenCalled());
    expect(vi.mocked(hook.resign).mock.calls[0][1]).toEqual([OLD]);
  });

  it("removes this browser’s own key after asking, and says where its gas went (ADR 0083)", async () => {
    const hook = healthy();
    render(<BrowserKeys security={hook} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove this browser’s key" }),
    );
    expect(hook.removeOwnKey).not.toHaveBeenCalled();
    expect(screen.getByText(/What it signed stops counting/)).toBeTruthy();
    expect(
      screen.getByText(
        /This browser then needs to be added again to vote and delegate\.$/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/recovery/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(hook.removeOwnKey).toHaveBeenCalled());
    expect((await screen.findByRole("status")).textContent).toMatch(
      /^This browser’s key is removed: 0\.9 t?TRUST back to your wallet\./,
    );
  });

  it("gives focus back to “Remove this browser’s key” on Cancel", () => {
    render(<BrowserKeys security={healthy()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove this browser’s key" }),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Yes, remove it" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Remove this browser’s key" }),
    );
  });

  it("says the key is removed but its gas stayed, no longer asking, once the refreshed data shows the key removed", async () => {
    const hook = healthy();
    vi.mocked(hook.removeOwnKey).mockResolvedValueOnce({
      kind: "gas-kept",
      message:
        "The key was removed, but its gas did not go back to your wallet (nonce too low); it is kept in this browser",
    });
    const { rerender } = render(<BrowserKeys security={hook} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove this browser’s key" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Yes, remove it" })).toBeNull();
    // the hook refreshed: this browser's key is no longer a signer
    rerender(
      <BrowserKeys
        security={
          {
            ...hook,
            data: {
              ...hook.data,
              recovery: {
                kind: "key-not-signer",
                manager: { address: DA, wallet: DA, version: 1 },
              },
              keys: [
                {
                  address: LOST,
                  thisDevice: false,
                  addedAt: 12n,
                  gas: parseEther("0.5"),
                },
              ],
            },
          } as typeof hook
        }
      />,
    ); // the same hook, refreshed
    expect(
      screen.getByText(
        /its gas did not go back to your wallet .* kept in this browser/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Adding this browser again sends that gas back first\./),
    ).toBeTruthy();
  });

  it("shows one line once this browser recovered after removing its key", async () => {
    const hook = healthy();
    const { rerender } = render(<BrowserKeys security={hook} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove this browser’s key" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await screen.findByText(/This browser’s key is removed/);
    const removed = {
      ...hook,
      data: {
        ...hook.data,
        recovery: {
          kind: "no-key",
          manager: { address: DA, wallet: DA, version: 1 },
        },
        keys: [
          {
            address: LOST,
            thisDevice: false,
            addedAt: 12n,
            gas: parseEther("0.5"),
          },
        ],
      },
    } as typeof hook; // the same hook, refreshed
    rerender(<BrowserKeys security={removed} />);
    await screen.findByText("Created recently: check it");
    fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
    await screen.findByText(/^Added: /);
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("offers no removal of its own key in a browser with no key", () => {
    render(<BrowserKeys security={securityHook()} />);
    expect(
      screen.queryByRole("button", { name: "Remove this browser’s key" }),
    ).toBeNull();
  });

  it("shows the recovery, not “Declare lost”, in a browser with no key", () => {
    render(<BrowserKeys security={securityHook()} />);
    expect(screen.queryByRole("button", { name: /^Declare lost/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Add this browser" }),
    ).toBeTruthy();
  });
});

describe("ManagerSecurity: the modal’s sections (ADR 0087)", () => {
  it("asks for “Revoke everything” inside a danger zone that says what stops", () => {
    render(<RevokeEverything security={securityHook()} />);
    const zone = within(screen.getByRole("region", { name: "Danger zone" }));
    expect(
      zone.getByText(
        /every delegation you gave and the voices[\s\S]*entrusted to you stop/,
      ),
    ).toBeTruthy();
    fireEvent.click(zone.getByRole("button", { name: "Revoke everything" }));
    expect(
      zone.getByRole("button", { name: "Yes, revoke everything" }),
    ).toBeTruthy();
  });

  it("shows no danger zone once nothing is left to revoke", () => {
    const hook = securityHook();
    render(
      <RevokeEverything
        security={
          {
            ...hook,
            data: hook.data && { ...hook.data, revocable: false },
          } as typeof hook
        }
      />,
    ); // the same hook, nothing linked
    expect(screen.queryByRole("region", { name: "Danger zone" })).toBeNull();
  });

  it("lists the keys under “Browser keys”, the recovery under “Add this browser” first, and what it is given between", () => {
    render(
      <BrowserKeys security={securityHook()}>
        <p>the browser account’s details</p>
      </BrowserKeys>,
    );
    const regions = screen.getAllByRole("region");
    expect(
      regions.map(
        (r) =>
          r.getAttribute("aria-labelledby") &&
          document.getElementById(r.getAttribute("aria-labelledby") ?? "")
            ?.textContent,
      ),
    ).toEqual(["Add this browser", "Browser keys"]);
    expect(
      within(regions[0]).getByRole("button", { name: "Add this browser" }),
    ).toBeTruthy();
    expect(
      regions[0].compareDocumentPosition(
        screen.getByText("the browser account’s details"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(regions[1]).getByRole("list", { name: "Browser keys" }),
    ).toBeTruthy();
  });
});

describe("ManagerSecurity: adding this browser reads short (ADR 0088)", () => {
  const inState = (
    kind: "no-key" | "key-not-signer" | "pending-key-signer",
    resignCandidates?: () => Promise<ResignCandidate[]>,
  ) => {
    const hook = securityHook();
    return {
      ...hook,
      ...(resignCandidates && { resignCandidates }),
      data: {
        ...hook.data,
        recovery: { kind, manager: { address: DA, wallet: DA, version: 1 } },
      },
    } as typeof hook; // the same hook, in another recovery state
  };

  it.each([
    ["no-key", "This browser can’t sign for you yet."],
    ["key-not-signer", "The key saved here no longer signs."],
    [
      "pending-key-signer",
      "Adding this browser stopped after its new key was added: finish it.",
    ],
  ] as const)(
    "says in one sentence why a browser in state %s is added",
    async (kind, sentence) => {
      render(<BrowserKeys security={inState(kind)} />);
      await screen.findByText("Created recently: check it");
      expect(screen.getByRole("alert").textContent).toBe(sentence);
    },
  );

  it("names the gas field and the two wallet confirmations, no more", async () => {
    render(<BrowserKeys security={inState("no-key")} />);
    await screen.findByText("Created recently: check it");
    expect(screen.getByLabelText(/^Gas for its key \(t?TRUST\)$/)).toBeTruthy();
    expect(screen.queryByText(/Pays the new key/)).toBeNull();
    expect(screen.getByText("Your wallet confirms twice.")).toBeTruthy();
  });

  it("finishes a stopped addition without the gas field nor the wallet line", async () => {
    render(<BrowserKeys security={inState("pending-key-signer")} />);
    await screen.findByText("Created recently: check it");
    expect(
      screen.getByRole("button", { name: "Finish adding this browser" }),
    ).toBeTruthy();
    expect(screen.queryByText("Your wallet confirms twice.")).toBeNull();
    expect(
      screen.queryByRole("group", { name: "Also remove a key" }),
    ).toBeNull();
  });

  it("lists the other keys under “Also remove a key”, none ticked (ADR 0095)", async () => {
    render(<BrowserKeys security={inState("no-key")} />);
    const keys = within(
      await screen.findByRole("group", { name: "Also remove a key" }),
    );
    expect(keys.getByText(/what it signed stops counting/)).toBeTruthy();
    expect(
      (keys.getByRole("checkbox", { name: /^0xa0a0/ }) as HTMLInputElement)
        .checked,
    ).toBe(false); // a checkbox input
    expect(
      screen.queryByRole("button", { name: "Also remove a key" }),
    ).toBeNull();
  });

  it("removes no key ticked then unticked", async () => {
    const recover = vi.fn<(input: unknown) => Promise<void>>(async () => {});
    render(<BrowserKeys security={securityHook(recover)} />);
    const key = await screen.findByRole("checkbox", { name: /^0xa0a0/ });
    fireEvent.click(key);
    fireEvent.click(key);
    fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
    await waitFor(() => expect(recover).toHaveBeenCalled());
    expect(recover.mock.calls[0][0]).toMatchObject({ remove: [] });
  });

  describe("the steps name only what was picked (ADR 0095)", () => {
    // a recovery that never ends: the steps stay on screen
    const running = () =>
      vi.fn<(input: unknown) => Promise<void>>(() => new Promise(() => {}));
    const valid = { void: false, signer: LOST };
    const steps = () =>
      screen.getAllByRole("listitem").map((li) => li.textContent ?? "");

    it("adds the key and nothing else when no key is ticked and nothing is to re-sign", async () => {
      render(
        <BrowserKeys
          security={securityHook(running(), [candidate(OLD, B, false, valid)])}
        />,
      );
      await screen.findByRole("group", { name: "Also remove a key" });
      fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
      await waitFor(() =>
        expect(steps().some((t) => t.endsWith("Add the new key"))).toBe(true),
      );
      expect(steps().join("|")).not.toMatch(/remove|Re-sign/);
    });

    it("names the removal and the re-signing once a key is ticked", async () => {
      render(
        <BrowserKeys
          security={securityHook(running(), [candidate(OLD, B, false, valid)])}
        />,
      );
      fireEvent.click(await screen.findByRole("checkbox", { name: /^0xa0a0/ }));
      fireEvent.click(screen.getByRole("button", { name: "Add this browser" }));
      await waitFor(() =>
        expect(
          steps().some((t) =>
            t.endsWith("Add the new key, remove the one you picked"),
          ),
        ).toBe(true),
      );
      expect(steps().join("|")).toMatch(/Re-sign the delegations you ticked/);
    });
  });

  it("shows no re-sign block when nothing is to re-sign, nor while the list is read", async () => {
    const { unmount } = render(
      <BrowserKeys security={inState("no-key", async () => [])} />,
    );
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Add this browser",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    ); // a button
    expect(screen.queryByText("Delegations to re-sign")).toBeNull();
    expect(screen.queryByText(/nothing to re-sign/)).toBeNull();
    unmount();

    render(
      <BrowserKeys
        security={inState(
          "no-key",
          () => new Promise<ResignCandidate[]>(() => {}),
        )}
      />,
    );
    expect(screen.queryByText("Delegations to re-sign")).toBeNull();
    expect(screen.queryByText(/Reading your published delegations/)).toBeNull();
  });

  it("still says when the list could not be read", async () => {
    render(
      <BrowserKeys
        security={inState("no-key", async () =>
          Promise.reject(new Error("publisher down")),
        )}
      />,
    );
    expect(
      await screen.findByText(
        /Your published delegations couldn’t be read: publisher down/,
      ),
    ).toBeTruthy();
  });
});
