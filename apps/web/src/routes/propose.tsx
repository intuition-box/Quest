import { redirect } from "react-router";

/** Proposing a quest moved into the composer; old links open it on the home page. */
export function loader() {
  return redirect("/?new=quest", 301);
}
