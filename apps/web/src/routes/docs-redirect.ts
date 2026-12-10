import { redirect } from "react-router";

/** The documentation moved to /docs, where Fumadocs lays it out; old links follow. */
export function loader() {
  return redirect("/docs", 301);
}
