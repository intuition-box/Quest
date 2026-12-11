import type { ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@waveso/ui/tabs";

import { PROFILE_TABS, type ProfileTab } from "./profile-tab";

const isProfileTab = (value: unknown): value is ProfileTab =>
  PROFILE_TABS.some((tab) => tab.id === value);

/**
 * The profile's tabs (ADR 0096), on Wave UI's: one tab stop, and the arrows
 * select as they move (the panels are light to show), Home and End jump to
 * the ends. On a phone the list scrolls sideways.
 */
export function ProfileTabs({
  active,
  onSelect,
  children,
}: {
  active: ProfileTab;
  onSelect: (tab: ProfileTab) => void;
  /** The panels, one `ProfilePanel` per tab. */
  children: ReactNode;
}) {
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

/** The part of the profile a tab shows; only the selected one is drawn. */
export function ProfilePanel({
  tab,
  children,
}: {
  tab: ProfileTab;
  children: ReactNode;
}) {
  return <TabsContent value={tab}>{children}</TabsContent>;
}
