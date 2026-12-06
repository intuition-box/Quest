# 0017 — No deposit on the side opposite an owner's position

**Status:** Accepted
**Date:** 2026-12-06
**Amends:** 0014 (a new check before sizing, a new `notCast` reason, the plan reports dropped lines)
**Details:** `spec/plan/quest-delegation.md` "The delegate's vote in the app"; `apps/quest/app/lib/delegation/delegate-vote.ts`

## Context

The MultiVault reverts `MultiVault_HasCounterStake` (selector `0x332c26cd`) when a deposit's
receiver holds the opposite side of the triple: FOR on `(entry, best of, quest)` while holding
its counter-triple, or the reverse. Verified on testnet and on anvil forks of 13579 and 1155.
A delegate's vote is one `redeemDelegations` for its own voice and every carried one
(ADR 0006): one owner holding AGAINST on an entry the delegate stakes FOR would revert the
whole transaction, every other voice included.

## Decision

- Before building the call, the planner reads, on the vault's default curve read live, each
  voice owner's shares on the opposite side of every entry in the delegate's split, and
  **drops that owner's deposit on that entry**. The voice's other entries stay.
- **The dropped share stays unspent.** A carried vote is sized as before on the whole split
  (`min(cap, balance) / total`, ADR 0014), then the blocked lines are left out; the remaining
  lines keep the amounts they had. ADR 0006's "scaled, keeping the percentages" holds: the
  remaining lines keep their ratios to one another and to the delegate's split, and the vote
  never stakes more on an entry than the delegate's percentage gives it. Re-scaling the rest up
  to the cap would push the owner's weight onto entries the delegate weighted less.
- A voice whose **every** deposit is dropped is left out of the call, so its delegation is not
  used on the quest, and is reported `notCast` with the reason `holds-other-side`.
- The plan returns every dropped line as `{ owner, termId, entryId, holds }`, `holds` being the
  side the owner already holds, so the UI can say "<owner> already holds AGAINST here".
- The same check applies to the **delegate's own voice**, with one difference: its own
  withdrawals run first in the same call, so shares it withdraws there count as cleared. A flip
  (withdraw AGAINST, stake FOR) stays one vote; a partial withdrawal still blocks the deposit.
- The carried voices repeat the delegate's full split even when its own line is dropped: each
  owner is checked on its own positions.
- `MultiVault_HasCounterStake` gets a readable cause in `revert-messages.ts` for the case the
  chain changes between the plan and the transaction.

## Alternatives considered

- **Re-scale the remaining lines up to the cap or balance**: moves weight to entries the
  delegate did not choose for it; more TRUST spent than the delegate's split implies.
- **Withdraw the owner's opposite position first**: a delegate may only deposit (ADR 0004).
- **Leave the whole voice out when one entry is blocked**: the owner would lose the delegate's
  vote on every other entry.
- **Rely on the preflight**: the failing `eth_call` names the error, not the voice, and blocks
  every voice.

## Consequences

- A plan reads two vault values per split term (its triple and counter ids) and one share
  balance per voice owner and split term.
- An owner who stakes the other side between the plan and the transaction makes the
  transaction revert; the preflight names the cause and the delegate plans again.
