import { getAddress, isAddress } from "viem";

import { accountName, shortAddress } from "@/components/account-picker";
import { useMembershipClaims } from "@/members/members";

/** Display name per member address: the account atom's label (ENS when known), else the short address. */
export function useMemberNames() {
  const claims = useMembershipClaims();
  const names = new Map<string, string>();
  for (const t of claims.data?.triples ?? []) {
    const data = t.subject?.data;
    if (data && isAddress(data))
      names.set(getAddress(data), t.subject?.label ?? data);
  }
  return (a: string) =>
    accountName(names.get(getAddress(a))) ?? shortAddress(a);
}
