/** The profile's parts, in the order they are shown. */
export const PROFILE_TABS = [
  { id: "accounts", label: "Accounts" },
  { id: "delegates", label: "My delegates" },
  { id: "voices", label: "Voices I carry" },
  { id: "history", label: "History" },
] as const;

export type ProfileTab = (typeof PROFILE_TABS)[number]["id"];

/** The tab a `?tab=` value names; anything else is the first one. */
export const profileTabOf = (value: string | null): ProfileTab =>
  PROFILE_TABS.find((tab) => tab.id === value)?.id ?? "accounts";

/** The tab holding the element a link's `#hash` points at, for links written before the tabs. */
const HASH_TABS: Record<string, ProfileTab> = {
  "#my-delegates-title": "delegates",
  "#voices-title": "voices",
};

export const profileTabOfHash = (hash: string): ProfileTab | null =>
  HASH_TABS[hash] ?? null;
