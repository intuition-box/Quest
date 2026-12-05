import {
  useQuery,
  useQueryClient,
  type UseQueryOptions,
  type QueryKey,
} from '@tanstack/react-query'
import { createClient, type Client } from 'graphql-ws'
import { useEffect } from 'react'

import { INTUITION } from './network'

/**
 * Minimal GraphQL client for the Intuition V2 indexer (Hasura).
 * No auth required. Replaces the V1 `@0xintuition/graphql(_bp)` clients.
 */

export class IntuitionGraphQLError extends Error {
  constructor(public errors: Array<{ message: string }>) {
    super(errors.map((e) => e.message).join('; '))
    this.name = 'IntuitionGraphQLError'
  }
}

export async function gqlRequest<TData, TVars = Record<string, unknown>>(
  query: string,
  variables?: TVars,
  url: string = INTUITION.graphqlUrl,
): Promise<TData> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) {
    throw new Error(`Intuition GraphQL HTTP ${res.status}`)
  }
  const json = (await res.json()) as {
    data?: TData
    errors?: Array<{ message: string }>
  }
  if (json.errors?.length) throw new IntuitionGraphQLError(json.errors)
  return json.data as TData
}

/**
 * Turns a query document into subscriptions, one per top-level field (Hasura
 * accepts a single root field per subscription). Each part declares and gets
 * only the variables it uses (Hasura rejects unused ones).
 */
export function toLiveSubscriptions(
  doc: string,
  variables: Record<string, unknown> = {},
): Array<{ query: string; variables: Record<string, unknown> }> {
  const open = doc.indexOf('{')
  const head = doc.slice(0, open)
  const defsMatch = head.match(/\(([\s\S]*)\)/)
  const defs = new Map<string, string>()
  for (const m of (defsMatch?.[1] ?? '').matchAll(/\$(\w+)\s*:\s*([^,$)]+)/g)) {
    defs.set(m[1], m[2].trim())
  }
  // split the operation body into root fields (depth counts () and {})
  const body = doc.slice(open + 1, doc.lastIndexOf('}'))
  const fields: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '{' || c === '(') depth++
    else if (c === '}' || c === ')') {
      depth--
      if (depth === 0 && c === '}') {
        fields.push(body.slice(start, i + 1).trim())
        start = i + 1
      }
    }
  }
  return fields.map((field, i) => {
    const used = [...defs.keys()].filter((v) => new RegExp(`\\$${v}\\b`).test(field))
    const decl = used.length ? `(${used.map((v) => `$${v}: ${defs.get(v)}`).join(', ')})` : ''
    return {
      query: `subscription Live${i}${decl} { ${field} }`,
      variables: Object.fromEntries(
        used.filter((v) => v in variables).map((v) => [v, variables[v]]),
      ),
    }
  })
}

/**
 * react-query wrapper around gqlRequest.
 * `live`: after the first load, keep the data current with GraphQL
 * subscriptions (browser only), so changes made by anyone show up.
 */
export function useIntuitionQuery<TData, TVars = Record<string, unknown>>(
  key: QueryKey,
  query: string,
  variables?: TVars,
  options?: Omit<UseQueryOptions<TData, Error>, 'queryKey' | 'queryFn'> & {
    live?: boolean
  },
) {
  const { live, ...queryOptions } = options ?? {}
  const queryKey = ['intuition', INTUITION.key, ...key, variables]
  const queryClient = useQueryClient()
  const enabled = queryOptions.enabled ?? true
  const keyHash = JSON.stringify(queryKey)

  useEffect(() => {
    if (!live || !enabled || typeof window === 'undefined') return
    const parts = toLiveSubscriptions(
      query,
      (variables ?? {}) as Record<string, unknown>,
    )
    const stops = parts.map((part) =>
      gqlSubscribe<Partial<TData>>(part.query, part.variables, {
        next: (data) =>
          queryClient.setQueryData<TData>(
            queryKey,
            // only patch a full first load: before it, a partial result
            // (e.g. just the count) would break readers expecting every field
            (prev) => (prev === undefined ? prev : ({ ...prev, ...data } as TData)),
          ),
        error: (e) => console.warn('[intuition] live update failed', e),
      }),
    )
    return () => stops.forEach((stop) => stop())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, enabled, keyHash, query])

  return useQuery<TData, Error>({
    queryKey,
    queryFn: () => gqlRequest<TData, TVars>(query, variables),
    ...queryOptions,
  })
}

let wsClient: Client | null = null

/** Shared websocket client for subscriptions (browser only). */
export function getIntuitionWsClient(): Client {
  if (typeof window === 'undefined') {
    throw new Error('Intuition subscriptions are only available in the browser')
  }
  if (!wsClient) {
    wsClient = createClient({ url: INTUITION.graphqlWsUrl, lazy: true })
  }
  return wsClient
}

/** Subscribe to a GraphQL subscription; returns an unsubscribe function. */
export function gqlSubscribe<TData, TVars = Record<string, unknown>>(
  query: string,
  variables: TVars,
  handlers: {
    next: (data: TData) => void
    error?: (err: unknown) => void
  },
): () => void {
  return getIntuitionWsClient().subscribe<TData>(
    { query, variables: variables as Record<string, unknown> },
    {
      next: (msg) => {
        if (msg.errors?.length) {
          handlers.error?.(new IntuitionGraphQLError([...msg.errors]))
          return
        }
        if (msg.data) handlers.next(msg.data as TData)
      },
      error: (err) => handlers.error?.(err),
      complete: () => {},
    },
  )
}
