import { useEffect } from "react";

import {
  gqlRequest,
  gqlSubscribe,
  toLiveSubscriptions,
} from "@intuition-box/core/intuition/graphql";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseQueryOptions,
} from "@tanstack/react-query";

/**
 * react-query wrapper around gqlRequest.
 * `live`: after the first load, keep the data current with GraphQL
 * subscriptions (browser only), so changes made by anyone show up.
 */
export function useIntuitionQuery<TData, TVars = Record<string, unknown>>(
  key: QueryKey,
  query: string,
  variables?: TVars,
  options?: Omit<UseQueryOptions<TData, Error>, "queryKey" | "queryFn"> & {
    live?: boolean;
  },
) {
  const { live, ...queryOptions } = options ?? {};
  const queryKey = ["intuition", INTUITION.key, ...key, variables];
  const queryClient = useQueryClient();
  const enabled = queryOptions.enabled ?? true;
  const keyHash = JSON.stringify(queryKey);

  useEffect(() => {
    if (!live || !enabled || typeof window === "undefined") return;
    const parts = toLiveSubscriptions(
      query,
      (variables ?? {}) as Record<string, unknown>,
    );
    const stops = parts.map((part) =>
      gqlSubscribe<Partial<TData>>(part.query, part.variables, {
        next: (data) =>
          queryClient.setQueryData<TData>(
            queryKey,
            // only patch a full first load: before it, a partial result
            // (e.g. just the count) would break readers expecting every field
            (prev) =>
              prev === undefined ? prev : ({ ...prev, ...data } as TData),
          ),
        error: (e) => console.warn("[intuition] live update failed", e),
      }),
    );
    return () => stops.forEach((stop) => stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, enabled, keyHash, query]);

  return useQuery<TData, Error>({
    queryKey,
    queryFn: () => gqlRequest<TData, TVars>(query, variables),
    ...queryOptions,
  });
}
