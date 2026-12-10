import { redirect } from "react-router";

import { logout } from "@/lib/auth.server";

export async function loader() {
  return redirect("/");
}

export async function action() {
  return logout({ redirectTo: "/login" });
}
