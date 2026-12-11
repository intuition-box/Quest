import { useState } from "react";

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountPicker } from "./account-picker";

const people = vi.hoisted(() => ({
  ALICE: "0x0000000000000000000000000000000000000001",
  BOB: "0x0000000000000000000000000000000000000002",
  CAROL: "0x0000000000000000000000000000000000000003",
}));

// the indexer: Alice (named) and Bob (unnamed) are active in quests, and a
// search finds Carol for "car" and nobody for anything else
vi.mock("@/intuition/use-intuition-query", () => ({
  useIntuitionQuery: (
    key: readonly unknown[],
    _query: string,
    variables?: { q?: string },
    options?: { enabled?: boolean },
  ) => {
    if (key[0] === "quest-people")
      return {
        data: {
          triples: [
            {
              creator: { id: people.ALICE, label: "alice.box" },
              positions: [{ account: { id: people.BOB, label: null } }],
              counter_positions: [],
            },
          ],
        },
        isLoading: false,
        isFetching: false,
      };
    if (!options?.enabled)
      return { data: undefined, isLoading: false, isFetching: false };
    const found =
      variables?.q === "%car%"
        ? [{ id: people.CAROL, label: "carol.box" }]
        : [];
    return { data: { accounts: found }, isLoading: false, isFetching: false };
  },
}));
vi.mock("@/quests/scope", () => ({ QUEST_SCOPE: {} }));

// Base UI acts on the whole pointer sequence, as a browser sends it
const press = (element: HTMLElement) => {
  fireEvent.pointerDown(element, { pointerType: "mouse" });
  fireEvent.mouseDown(element);
  fireEvent.pointerUp(element, { pointerType: "mouse" });
  fireEvent.mouseUp(element);
  fireEvent.click(element);
};

function Field({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <>
      <label htmlFor="who">Who</label>
      <AccountPicker
        id="who"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        statusOf={(a) => (a === people.ALICE ? "member" : undefined)}
      />
    </>
  );
}

const field = () => screen.getByRole<HTMLInputElement>("combobox");

afterEach(() => vi.clearAllMocks());

describe("AccountPicker", () => {
  it("lists the people active in quests when opened", async () => {
    render(<Field onChange={vi.fn<(value: string) => void>()} />);
    press(field());

    const group = await screen.findByRole("group", {
      name: "Active in quests",
    });
    expect(group.textContent).toContain("alice.box");
    expect(group.textContent).toContain("Member");
    expect(group.textContent).toContain("No name");
  });

  it("fills the field with a picked account's name, its address beside it", async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Field onChange={onChange} />);
    press(field());
    press(await screen.findByRole("option", { name: /alice\.box/ }));

    expect(onChange).toHaveBeenLastCalledWith(people.ALICE);
    expect(field().value).toBe("alice.box");
    expect(screen.getByText("0x0000…0001")).toBeTruthy();
  });

  it("keeps an address typed in when the list closes", async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Field onChange={onChange} />);
    press(field());
    fireEvent.change(field(), { target: { value: people.CAROL } });

    // the indexer doesn't know it, so it is listed as it is
    expect(
      await screen.findByRole("option", { name: /0x0000…0003/ }),
    ).toBeTruthy();
    fireEvent.keyDown(field(), { key: "Escape" });

    expect(field().value).toBe(people.CAROL);
    expect(onChange).toHaveBeenLastCalledWith(people.CAROL);
  });

  it("searches every account by name, and says when nobody matches", async () => {
    render(<Field onChange={vi.fn<(value: string) => void>()} />);
    press(field());
    fireEvent.change(field(), { target: { value: "car" } });
    expect(
      await screen.findByRole("option", { name: /carol\.box/ }),
    ).toBeTruthy();

    fireEvent.change(field(), { target: { value: "zz" } });
    expect(
      await screen.findByText(
        "No account matches “zz”. Paste their full address.",
      ),
    ).toBeTruthy();
  });
});
