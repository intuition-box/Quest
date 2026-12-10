import { RELATIONS, type AtlasSignals, type Relation } from "./atlas-signals";

/**
 * The filters beside the onboarding's list of delegates (user, 2026-12-08):
 * by social proof (a minimum of people who trust, follow, interacted with,
 * collaborate with the account), by skill and by tool, all from Atlas's
 * attestations.
 */
export type DelegateFilters = {
  /** The least number of people behind each relation; 0 asks for nothing. */
  proof: Record<Relation, number>;
  skills: string[];
  tools: string[];
};
export const NO_FILTERS: DelegateFilters = {
  proof: { trust: 0, follow: 0, interacted: 0, collaborates: 0 },
  skills: [],
  tools: [],
};

/** How many filters are set. */
export const filterCount = (f: DelegateFilters) =>
  RELATIONS.filter((r) => f.proof[r] > 0).length +
  f.skills.length +
  f.tools.length;

/** A value that can be ticked, and how many of the listed accounts have it. */
export type FilterOption<T extends string = string> = {
  value: T;
  accounts: number;
};
/** A relation, and the most people behind it on one listed account: where its slider ends. */
export type ProofRange = { value: Relation; max: number };
export type FilterOptions = {
  proof: ProofRange[];
  skills: FilterOption[];
  tools: FilterOption[];
};

const tally = (labels: string[][]): FilterOption[] => {
  const seen = new Map<string, number>();
  for (const own of labels)
    for (const label of new Set(own))
      seen.set(label, (seen.get(label) ?? 0) + 1);
  return [...seen]
    .map(([value, accounts]) => ({ value, accounts }))
    .sort((a, b) => b.accounts - a.accounts || a.value.localeCompare(b.value));
};

/** What can be filtered on, from what Atlas says of the accounts listed: the most common first. */
export function filterOptions(
  listed: ReadonlyArray<AtlasSignals | undefined>,
): FilterOptions {
  const known = listed.filter((a): a is AtlasSignals => !!a);
  return {
    proof: RELATIONS.map((value) => ({
      value,
      max: Math.max(0, ...known.map((a) => a[value].accounts.length)),
    })),
    skills: tally(known.map((a) => a.skills.map((s) => s.label))),
    tools: tally(known.map((a) => a.tools.map((t) => t.label))),
  };
}

/**
 * Every minimum of social proof must be met; of the skills ticked, one is
 * enough, and so for the tools: ticking a second skill widens the list,
 * ticking a tool as well narrows it.
 */
export function passesFilters(
  atlas: AtlasSignals | undefined,
  f: DelegateFilters,
): boolean {
  if (filterCount(f) === 0) return true;
  if (!atlas) return false;
  return (
    RELATIONS.every((r) => atlas[r].accounts.length >= f.proof[r]) &&
    (f.skills.length === 0 ||
      atlas.skills.some((s) => f.skills.includes(s.label))) &&
    (f.tools.length === 0 || atlas.tools.some((t) => f.tools.includes(t.label)))
  );
}

export const toggled = <T>(list: readonly T[], value: T): T[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

/**
 * The default order of the list (user, 2026-12-08): the accounts the most
 * people trust first. Equal accounts keep the order they came in.
 */
export function byTrust<T>(
  listed: readonly T[],
  atlasOf: (item: T) => AtlasSignals | undefined,
): T[] {
  const trusted = (item: T) => atlasOf(item)?.trust.accounts.length ?? 0;
  return listed
    .map((item, index) => ({ item, index, trust: trusted(item) }))
    .sort((a, b) => b.trust - a.trust || a.index - b.index)
    .map((x) => x.item);
}
