import type { ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@waveso/ui/tabs";

import { PROFILE_TABS, type ProfileTab } from "./profile-tab";

const isProfileTab = (value: unknown): value is ProfileTab =>
  PROFILE_TABS.some((tab) => tab.id === value);

export interface ProfileTabsProps {
  active: ProfileTab;
  onSelect: (tab: ProfileTab) => void;
  /** The panels, one `ProfilePanel` per tab. */
  children: ReactNode;
}

/**
 * The profile's tabs (ADR 0096), on Wave UI's: one tab stop, and the arrows
 * select as they move (the panels are light to show), Home and End jump to
 * the ends. On a phone the list scrolls sideways.
 */
export function ProfileTabs({ active, onSelect, children }: ProfileTabsProps) {
  return (
    <Tabs
      value={active}
      onValueChange={(next) => {
        if (isProfileTab(next)) onSelect(next);
      }}
      className="gap-6"
    >
      <TabsList
        aria-label="Profile sections"
        activateOnFocus
        className="max-w-full scrollbar-none justify-start overflow-x-auto"
      >
        {PROFILE_TABS.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className="flex-none">
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
}

export interface ProfilePanelProps {
  tab: ProfileTab;
  children: ReactNode;
}

/**
 * The part of the profile a tab shows; only the selected one is drawn. The
 * panel is a tab stop, so it takes the ring Wave UI's tabs draw on focus,
 * which Wave UI's panel leaves out.
 */
export function ProfilePanel({ tab, children }: ProfilePanelProps) {
  return (
    <TabsContent
      value={tab}
      className="rounded-lg focus-visible:ring-3 focus-visible:ring-focus/50"
    >
      {children}
    </TabsContent>
  );
}
