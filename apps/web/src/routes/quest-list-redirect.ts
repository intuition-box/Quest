import { redirect } from "react-router";

import { PATHS } from "@/lib/paths";

export async function loader() {
  // `/app/quest` names no quest: the quests are listed at `/app`.
  return redirect(PATHS.APP);
}
