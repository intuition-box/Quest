import {
  useQuery,
  type UseQueryOptions,
  type QueryKey,
} from '@tanstack/react-query'
import { createClient, type Client } from 'graphql-ws'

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

/** react-query wrapper around gqlRequest. */
export function useIntuitionQuery<TData, TVars = Record<string, unknown>>(
  key: QueryKey,
  query: string,
  variables?: TVars,
  options?: Omit<UseQueryOptions<TData, Error>, 'queryKey' | 'queryFn'>,
) {
  return useQuery<TData, Error>({
    queryKey: ['intuition', INTUITION.key, ...key, variables],
    queryFn: () => gqlRequest<TData, TVars>(query, variables),
    ...options,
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
