import { redirect } from "react-router";

import { safeRedirectPath } from "@/lib/redirect";

import type { Route } from "./+types/app-redirect";

export async function loader({ url }: Route.LoaderArgs) {
  const redirectTo = url.searchParams.get("redirectTo");
  throw redirect(safeRedirectPath(redirectTo));
}

export default function Index() {
  return null;
}
