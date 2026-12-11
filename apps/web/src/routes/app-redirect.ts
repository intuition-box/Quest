import { redirect } from "react-router";

import type { Route } from "./+types/app-redirect";

/**
 * The app moved from /app to the root of the site, and a quest from
 * /app/quest/:id to /quests/:id. A link to an old address, shared in Discord
 * or the docs, lands on the new one, with its query kept (the browser keeps
 * the hash).
 */
export function loader({ params, url }: Route.LoaderArgs) {
  const rest = params["*"] ?? "";
  const path =
    rest === "quest" || rest.startsWith("quest/")
      ? `quests${rest.slice(5)}`
      : rest;
  return redirect(`/${path}${url.search}`, 301);
}
