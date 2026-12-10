import { useState } from "react";

import { fireEvent, render, screen } from "@testing-library/react";
import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ChooseDelegates } from "./choose-delegates";

const account = (n: number) =>
  `0x${n.toString(16).padStart(40, "0")}` as Address;
const CANDIDATES = Array.from({ length: 12 }, (_, i) => ({
  account: account(i + 1),
  label: `p${i + 1}.box`,
  quests: 12 - i,
  member: i < 3,
}));

vi.mock("@/delegation/use-delegate-candidates", () => ({
  useDelegateCandidates: () => ({
    candidates: CANDIDATES,
    memberCount: 3,
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/delegation/use-delegate-reputation", () => ({
  useDelegateReputation: () => ({
    of: () => ({ carried: undefined, atlas: undefined, names: {} }),
    isLoading: false,
  }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }),
}));
vi.mock("@/components/account-picker", async (original) => ({
  ...(await original<typeof import("@/components/account-picker")>()),
  AccountPicker: ({
    id,
    value,
    onChange,
  }: {
    id: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

function Harness({
  onContinue = () => {},
  wallet,
}: {
  onContinue?: () => void;
  wallet?: Address;
}) {
  const [chosen, setChosen] = useState<Address[]>([]);
  return (
    <ChooseDelegates
      chosen={chosen}
      onChange={setChosen}
      wallet={wallet}
      onContinue={onContinue}
      onBack={() => {}}
    />
  );
}

const card = (name: string) =>
  screen.getByRole("button", {
    name: new RegExp(`^${name.replace(".", "\\.")}\\b`),
  });

describe("ChooseDelegates", () => {
  it("lists the candidates, members marked, and cannot continue with nobody", () => {
    render(<Harness />);
    expect(screen.getAllByText("Member")).toHaveLength(3);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Choose at least one",
      }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("Pick 5 to 10 people");
  });

  it("counts the chosen against the recommended 5 to 10 and shows the equal share", () => {
    render(<Harness />);
    for (const n of [1, 2, 3]) fireEvent.click(card(`p${n}.box`));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("3 chosen. 2 more to reach the recommended 5");
    for (const n of [4, 5]) fireEvent.click(card(`p${n}.box`));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("5 chosen. Each starts with 20 % of your voice");
    expect(card("p1.box").getAttribute("aria-pressed")).toBe("true");
    for (const n of [6, 7, 8, 9, 10, 11]) fireEvent.click(card(`p${n}.box`));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("11 chosen. More than 10");
  });

  it("takes a delegate out when clicked again, and continues with the set", () => {
    const onContinue = vi.fn<() => void>();
    render(<Harness onContinue={onContinue} />);
    fireEvent.click(card("p1.box"));
    fireEvent.click(card("p2.box"));
    fireEvent.click(card("p1.box"));
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with 1 delegate" }),
    );
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("searches the list as the name or the address is typed", () => {
    render(<Harness />);
    const filter = screen.getByLabelText(/Search the list/);
    fireEvent.change(filter, { target: { value: "P1" } });
    // p1, p10, p11, p12
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(4);
    expect(screen.getByRole("status", { name: "Matches" }).textContent).toBe(
      "4 of 12",
    );
    fireEvent.change(filter, { target: { value: account(7).slice(0, 42) } });
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(1);
    fireEvent.change(filter, { target: { value: "nobody" } });
    expect(
      screen.getByText(/Nobody on the list matches “nobody”/),
    ).toBeTruthy();
  });

  it("adds an address that is not listed, and refuses the wallet itself", () => {
    render(<Harness wallet={account(99)} />);
    const filter = screen.getByLabelText(/Search the list/);
    fireEvent.change(filter, { target: { value: account(50) } });
    fireEvent.click(screen.getByRole("button", { name: "Add as a delegate" }));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("1 chosen");
    fireEvent.change(filter, { target: { value: account(99) } });
    expect(screen.getByRole("alert").textContent).toContain("your own wallet");
    expect(
      screen.queryByRole("button", { name: "Add as a delegate" }),
    ).toBeNull();
  });
});
