import { Link } from "react-router";

import { LOW_BALANCE_CASTS } from "@intuition-box/core/delegation/delegate-split";
import { Badge } from "@waveso/ui/badge";

import { useDelegationBudget } from "@/delegation/use-delegation-budget";
import { VOTING_ACCOUNT_ID } from "@/profile/control-dashboard";

/**
 * The header's low-balance badge (spec/plan/voting-account.md "Decided" 4):
 * shown while the voting account covers fewer than three casts at the total
 * per quest, linking to the voting account on the profile page.
 */
export function LowBalanceBadge() {
  const budget = useDelegationBudget();
  if (!budget?.low) return null;
  return (
    // outlined, with the warning in its dot: the words keep full contrast in both themes
    <Badge
      variant="outline"
      render={
        <Link
          to={`/app/profile#${VOTING_ACCOUNT_ID}`}
          title={`Your voting account covers fewer than ${LOW_BALANCE_CASTS.toString()} casts for your delegates`}
        />
      }
    >
      <span aria-hidden className="size-1.5 rounded-full bg-warning" />
      Low delegation budget
    </Badge>
  );
}
