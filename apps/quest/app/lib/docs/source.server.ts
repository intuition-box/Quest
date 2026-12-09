import { loader } from 'fumadocs-core/source'

import { create, docs } from './collections'

/**
 * The documentation's pages, as Fumadocs reads them from `content/docs`:
 * the page tree for the sidebar, and each page by its slugs. Server only.
 */
export const source = loader({
  source: await create.sourceAsync(docs.doc, docs.meta),
  baseUrl: '/docs',
})
