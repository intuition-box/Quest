import { useState } from "react";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { profileTabOf, profileTabOfHash, type ProfileTab } from "./profile-tab";
import { ProfilePanel, ProfileTabs } from "./profile-tabs";

function Harness() {
  const [tab, setTab] = useState<ProfileTab>("accounts");
  return (
    <>
      <ProfileTabs active={tab} onSelect={setTab} />
      <ProfilePanel tab={tab}>{`panel:${tab}`}</ProfilePanel>
    </>
  );
}

const tab = (name: string) => screen.getByRole("tab", { name });

describe("profile tabs (ADR 0096)", () => {
  it("reads the tab from the address, and falls back to Accounts", () => {
    expect(profileTabOf("delegates")).toBe("delegates");
    expect(profileTabOf("voices")).toBe("voices");
    expect(profileTabOf("history")).toBe("history");
    expect(profileTabOf(null)).toBe("accounts");
    expect(profileTabOf("nope")).toBe("accounts");
  });

  it("opens the right tab for a link written before the tabs", () => {
    expect(profileTabOfHash("#my-delegates-title")).toBe("delegates");
    expect(profileTabOfHash("#voices-title")).toBe("voices");
    expect(profileTabOfHash("#voting-account")).toBeNull();
    expect(profileTabOfHash("")).toBeNull();
  });

  it("shows one panel, labelled by its tab", () => {
    render(<Harness />);
    expect(tab("Accounts").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab("My delegates"));
    expect(tab("My delegates").getAttribute("aria-selected")).toBe("true");
    expect(tab("Accounts").getAttribute("aria-selected")).toBe("false");
    expect(
      screen.getByRole("tabpanel", { name: "My delegates" }).textContent,
    ).toBe("panel:delegates");
  });

  it("moves with the arrows, Home and End, wrapping at the ends", () => {
    render(<Harness />);
    expect(
      screen.getByRole("tablist", { name: "Profile sections" }),
    ).toBeTruthy();
    const current = () => screen.getByRole("tab", { selected: true });
    const selected = () => current().textContent;
    fireEvent.keyDown(current(), { key: "ArrowRight" });
    expect(selected()).toBe("My delegates");
    fireEvent.keyDown(current(), { key: "End" });
    expect(selected()).toBe("History");
    fireEvent.keyDown(current(), { key: "ArrowRight" });
    expect(selected()).toBe("Accounts");
    fireEvent.keyDown(current(), { key: "ArrowLeft" });
    expect(selected()).toBe("History");
    fireEvent.keyDown(current(), { key: "Home" });
    expect(selected()).toBe("Accounts");
    // only the selected tab is in the tab order
    expect(tab("Accounts").tabIndex).toBe(0);
    expect(tab("History").tabIndex).toBe(-1);
  });
});
