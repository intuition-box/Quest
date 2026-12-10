import {
  castsCovered,
  isLowBalance,
} from "@intuition-box/core/delegation/delegate-split";

import { useAccountSetup } from "./use-account-setup";
import { useMyDelegations } from "./use-my-delegations";

/**
 * The voting account's budget against the delegates it pays for
 * (spec/plan/voting-account.md "Budget", "Decided" 4): the total per quest
 * (the sum of the live delegations' caps), the casts the balance covers at
 * that total, and whether it covers fewer than three. The budget is the one
 * the setup reads (spec/plan/delegation-manager.md "Setup"). Null until both
 * are read.
 */
export type DelegationBudget = {
  balance: bigint;
  totalPerQuest: bigint;
  casts: bigint | null;
  low: boolean;
};

export function useDelegationBudget(): DelegationBudget | null {
  const { status } = useAccountSetup();
  const { data } = useMyDelegations();
  if (status.kind !== "read" || data?.kind !== "found") return null;
  const balance = status.setup.state.budget;
  const totalPerQuest = data.totalPerQuest;
  return {
    balance,
    totalPerQuest,
    casts: castsCovered(balance, totalPerQuest),
    low: isLowBalance(balance, totalPerQuest),
  };
}
