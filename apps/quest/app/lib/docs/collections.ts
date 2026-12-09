/// <reference types="vite/client" />
import { fromConfig } from 'fumadocs-mdx/runtime/vite'

import type * as Config from '../../../source.config'

/**
 * The documentation's files, as Fumadocs' runtime wants them. Fumadocs can
 * generate this index itself, but with the `base` option of
 * `import.meta.glob`, which only exists from Vite 6. On Vite 5 the globs are
 * written relative to this file and their keys brought back to `./page.mdx`.
 */
const ROOT = '../../../content/docs/'
const rebased = <T,>(found: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(found).map(([path, load]) => [`./${path.slice(ROOT.length)}`, load]))

export const create = fromConfig<typeof Config>()

export const docs = {
  doc: create.doc('docs', 'content/docs', rebased(import.meta.glob(['../../../content/docs/**/*.{mdx,md}'], { query: { collection: 'docs' } }))),
  meta: create.meta(
    'docs',
    'content/docs',
    rebased(import.meta.glob(['../../../content/docs/**/*.{json,yaml}'], { import: 'default', query: { collection: 'docs' } })),
  ),
}
