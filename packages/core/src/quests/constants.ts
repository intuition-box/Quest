/** The quest ontology's names. Atoms are found by label at runtime, never by a hard-coded term id. */

/**
 * The one predicate of the ontology:
 *  - (entry, "best of", quest)                  an entry to a quest
 *  - (quest, "best of", "Intuition.box Quest")  a quest (proposal)
 * Staking FOR / AGAINST a "best of" triple is voting for / against it.
 */
export const BEST_OF = "best of";
/** Object of every quest claim. */
export const QUEST_COLLECTION = "Intuition.box Quest";

/** Schedule and reward predicates; only admin-created triples count. */
export const META = {
  startsOn: "starts_on",
  endsOn: "ends_on",
  reward: "total cash prize",
} as const;

/**
 * Membership: (account, "is member of", "intuition.box"). A member counts only
 * when a quest admin holds a FOR stake on that claim. Both wordings in use on
 * the graph are accepted.
 */
export const MEMBER_PREDICATES = ["is member of", "is a member of"];
export const MEMBER_ORGS = ["intuition.box", "Intuition Box"];

/** One quest every week. */
export const QUEST_DURATION_DAYS = 7;
/** $250 per quest; the top 3 entries share it by member votes (standings.ts). */
export const DEFAULT_REWARD = { amount: 250, ticker: "USDC" };
