import { LOW_BALANCE_CASTS } from '@intuition-box/core/delegation/delegate-split'
import { useDelegationBudget } from '@/delegation/use-delegation-budget'
import { Link } from '@remix-run/react'

import { VOTING_ACCOUNT_ID } from '@/profile/control-dashboard'

/**
 * The header's low-balance badge (spec/plan/voting-account.md "Decided" 4):
 * shown while the voting account covers fewer than three casts at the total
 * per quest, linking to the voting account on the profile page.
 */
export function LowBalanceBadge() {
  const budget = useDelegationBudget()
  if (!budget?.low) return null
  return (
    <Link
      to={`/app/profile#${VOTING_ACCOUNT_ID}`}
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/40"
      title={`Your voting account covers fewer than ${LOW_BALANCE_CASTS.toString()} casts for your delegates`}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-400" />
      Low delegation budget
    </Link>
  )
}
