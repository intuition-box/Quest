import { redirect } from "react-router";

export function loader() {
  // `/quests` names no quest: the quests are listed on the home page.
  return redirect("/");
}
