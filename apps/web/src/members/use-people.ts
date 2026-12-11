import { useCallback, useMemo } from "react";

import { getAddress, type Address } from "viem";

import { accountName } from "@/components/account-picker";
import { useDelegateCandidates } from "@/delegation/use-delegate-candidates";
import {
  useDelegateReputation,
  type DelegateReputation,
} from "@/delegation/use-delegate-reputation";
import { useQuestMembers } from "@/quests/standings";

import { useAccountNames } from "./use-account-names";

/** What the onboarding's delegate card shows of a person (ADR 0084). */
export type Person = {
  account: Address;
  name: string;
  member: boolean;
  /** Quests the account voted on. */
  quests: number;
  reputation: DelegateReputation;
};

/**
 * Everything a list of person cards needs, read once for the whole list
 * (ADR 0084): the reads the onboarding's choice makes (candidates for the
 * votes and Atlas labels, the reputation for Atlas and the voices carried,
 * the Intuition names), shared through their query cache.
 */
export function usePeople(accounts: readonly Address[]) {
  const { members } = useQuestMembers();
  const { candidates } = useDelegateCandidates();
  const memberKey = members.join(",");
  // stable while the member list is: the reputation's counts derive from it
  const isMember = useCallback(
    (a: string) => members.some((m) => m.toLowerCase() === a.toLowerCase()),
    // the member list is rebuilt each render; its content is the key
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [memberKey],
  );
  const reputation = useDelegateReputation({ delegates: accounts, isMember });
  const names = useAccountNames(accounts);
  const known = useMemo(
    () => new Map(candidates.map((c) => [c.account, c])),
    [candidates],
  );

  const of = (address: Address): Person => {
    const account = getAddress(address);
    const candidate = known.get(account);
    return {
      account,
      name: accountName(candidate?.label) ?? names.nameOf(account),
      member: isMember(account),
      quests: candidate?.quests ?? 0,
      reputation: reputation.of(account),
    };
  };
  /** The account has an Atlas or Intuition name; otherwise its `name` is its short address. */
  const named = (address: Address) =>
    !!accountName(known.get(getAddress(address))?.label) ||
    names.hasName(address);
  return { of, named, memberCount: members.length };
}
