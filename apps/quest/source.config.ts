import { defineConfig, defineDocs } from 'fumadocs-mdx/config'

/** The documentation: MDX pages and their `meta.json` under `content/docs`, served at /docs. */
export const docs = defineDocs({ dir: 'content/docs' })

export default defineConfig()
