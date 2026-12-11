import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

/** The documentation's pages: the MDX files and their `meta.json` under `content/docs`. */
export const docs = defineDocs({ dir: "content/docs" });

/** The pages as Fumadocs reads them: the page tree for the sidebar, and each page by its slugs. */
export const source = loader({
  source: docs.toFumadocsSource(),
  baseUrl: "/docs",
});
