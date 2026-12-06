import { castsCovered, isLowBalance } from '@lib/delegation/delegate-split'

import { useMyDelegations } from './useMyDelegations'
import { useVotingAccount } from './useVotingAccount'

/**
 * The voting account's budget against the delegates it pays for
 * (spec/plan/voting-account.md "Budget", "Decided" 4): the total per quest
 * (the sum of the live delegations' caps), the casts the balance covers at
 * that total, and whether it covers fewer than three. Null until both are read.
 */
export type DelegationBudget = { balance: bigint; totalPerQuest: bigint; casts: bigint | null; low: boolean }

export function useDelegationBudget(): DelegationBudget | null {
  const { status } = useVotingAccount()
  const { data } = useMyDelegations()
  if (status.kind !== 'read' || data?.kind !== 'found') return null
  const balance = status.info.state.balance
  const totalPerQuest = data.totalPerQuest
  return { balance, totalPerQuest, casts: castsCovered(balance, totalPerQuest), low: isLowBalance(balance, totalPerQuest) }
}
