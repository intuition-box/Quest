import { redirect } from "react-router";

import type { Route } from "./+types/quest-tab-redirect";

/** /app/quest/:id → the Overview tab (default tab of a quest). */
export function loader({ params }: Route.LoaderArgs) {
  return redirect(`/app/quest/${params.id}/overview`);
}
