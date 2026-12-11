import { useLocation } from "react-router";

/** What the composer creates (spec/brainstorm/dao-and-content-types.md). */
export type ComposerType = "quest" | "member" | "entry";

/** The query that opens the composer, `?new=quest`, on any page. */
export const COMPOSER_PARAM = "new";
/** The quest an entry goes to, when the composer is opened from it. */
export const COMPOSER_QUEST_PARAM = "quest";

/**
 * Where a link opens the composer: the current page, with its query, and the
 * composer over it.
 */
export function useComposerHref(type: ComposerType, quest?: string): string {
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  params.set(COMPOSER_PARAM, type);
  if (quest) params.set(COMPOSER_QUEST_PARAM, quest);
  else params.delete(COMPOSER_QUEST_PARAM);
  return `${pathname}?${params.toString()}`;
}
