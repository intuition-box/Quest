import { useCallback, useMemo } from "react";

import { getAddress, isAddress } from "viem";

import { accountName, shortAddress } from "@/components/account-picker";
import { useIntuitionQuery } from "@/intuition/use-intuition-query";

// The indexer keys accounts by checksummed address.
const NAMES = /* GraphQL */ `
  query AccountNames($ids: [String!]!) {
    accounts(where: { id: { _in: $ids } }) {
      id
      label
    }
  }
`;

/**
 * The Intuition names (`zet.box`, `alice.eth`) of a set of addresses, one
 * indexer read for all of them. `nameOf` gives the name, or the short address
 * when the account has none.
 */
export function useAccountNames(
  addresses: ReadonlyArray<string | null | undefined>,
) {
  const ids = useMemo(
    () =>
      [
        ...new Set(
          addresses
            .filter((a): a is string => !!a && isAddress(a))
            .map((a) => getAddress(a)),
        ),
      ].sort(),
    // the list is rebuilt each render; its content is the key
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addresses.join(",")],
  );
  const query = useIntuitionQuery<{
    accounts: Array<{ id: string; label: string | null }>;
  }>(
    ["account-names", ids.join(",")],
    NAMES,
    { ids },
    { enabled: ids.length > 0, staleTime: 5 * 60_000 },
  );
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of query.data?.accounts ?? []) {
      const name = accountName(a.label);
      if (name && isAddress(a.id)) map.set(getAddress(a.id), name);
    }
    return map;
  }, [query.data]);

  const nameOf = useCallback(
    (address: string) =>
      (isAddress(address) ? names.get(getAddress(address)) : undefined) ??
      shortAddress(address),
    [names],
  );
  return {
    nameOf,
    hasName: (address: string) =>
      isAddress(address) && names.has(getAddress(address)),
  };
}
