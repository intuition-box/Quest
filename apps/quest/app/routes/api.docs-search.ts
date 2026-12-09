import { source } from '@lib/docs/source.server'
import { json, type LoaderFunctionArgs } from '@remix-run/node'
import { createFromSource } from 'fumadocs-core/search/server'

/** The documentation's search: an index of every page, built once on the server and asked by the search dialog. */
const server = createFromSource(source, { language: 'english' })

/**
 * Fumadocs' own handler (`server.GET`) answers with `Response.json`, which the
 * fetch Remix installs on Node does not have: the search is called directly.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url)
  const query = url.searchParams.get('query')
  if (!query) return json([])
  return json(await server.search(query, { locale: url.searchParams.get('locale') ?? undefined, tag: url.searchParams.get('tag') ?? undefined }))
}
