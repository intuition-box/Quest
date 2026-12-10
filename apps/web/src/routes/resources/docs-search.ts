import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@/docs/source";

import type { Route } from "./+types/docs-search";

/** The documentation's search: an index of every page, built once on the server and asked by the search dialog. */
const server = createFromSource(source, { language: "english" });

export async function loader({ request }: Route.LoaderArgs) {
  return server.GET(request);
}
