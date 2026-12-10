import { data } from "react-router";

import { isTheme } from "@0xintuition/buildproof_ui";

import { setTheme } from "@/lib/theme.server";

import type { Route } from "./+types/set-theme";

export async function action({ request }: Route.ActionArgs) {
  const requestText = await request.text();
  const form = new URLSearchParams(requestText);
  const theme = form.get("theme");

  if (!isTheme(theme)) {
    return data({
      success: false,
      message: `theme value of ${theme} is not a valid theme`,
    });
  }

  return data(
    { success: true },
    {
      headers: {
        "Set-Cookie": setTheme(theme === "system" ? undefined : theme),
      },
    },
  );
}
