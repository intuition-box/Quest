import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { PROFILE_TABS, type ProfileTab } from "./profile-tab";

const tabId = (id: ProfileTab) => `profile-tab-${id}`;
const panelId = (id: ProfileTab) => `profile-panel-${id}`;

/**
 * The tab list: one tab stop, the arrows move between tabs and select at once
 * (the panels are light to show), Home and End jump to the ends.
 */
export function ProfileTabs({
  active,
  onSelect,
}: {
  active: ProfileTab;
  onSelect: (tab: ProfileTab) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = PROFILE_TABS.findIndex((tab) => tab.id === active);
    const last = PROFILE_TABS.length - 1;
    const to =
      event.key === "ArrowRight"
        ? at === last
          ? 0
          : at + 1
        : event.key === "ArrowLeft"
          ? at === 0
            ? last
            : at - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (to === null) return;
    event.preventDefault();
    const next = PROFILE_TABS[to].id;
    onSelect(next);
    list.current
      ?.querySelector<HTMLElement>(`#${tabId(next)}`)
      ?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Profile sections"
      className="inline-flex max-w-full [scrollbar-width:none] gap-1 overflow-x-auto rounded-full border border-white/10 bg-ib-card p-1 text-sm whitespace-nowrap [&::-webkit-scrollbar]:hidden"
    >
      {PROFILE_TABS.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabId(tab.id)}
            aria-selected={selected}
            aria-controls={panelId(tab.id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={onKeyDown}
            className={`rounded-full px-4 py-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-ib-brand/50 focus-visible:outline-hidden ${
              selected
                ? "bg-white/10 text-white"
                : "text-white/55 hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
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
  return (
    <div
      role="tabpanel"
      id={panelId(tab)}
      aria-labelledby={tabId(tab)}
      className="mt-6"
    >
      {children}
    </div>
  );
}
