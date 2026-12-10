# 0069 — A carried voice whose owner withdrew its approval is left out

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** PR #21 review, finding 2; `planDelegateVote` in `apps/quest/app/lib/delegation/delegate-vote.ts`

## Context

A delegate's carried voices go in one `redeemDelegations`. An owner who withdrew its voting
account's MultiVault approval makes its deposit revert `MultiVault_SenderNotApproved`, and the
whole call with it: the delegate could cast none of the other voices. The MultiVault keeps
approvals with no getter; reading one means scanning `ApprovalTypeUpdated` logs per owner.

## Decision

- `planDelegateVote` simulates the planned redemption from the delegate's DA (`eth_call`, as the
  cast does) when its client can `call`.
- On `MultiVault_SenderNotApproved`, each cast voice is simulated alone; every voice refused that
  way is left out with the reason `not-approved`, and the rest is planned again and cast in one
  call. The carrier vote (`planCarrierVote`) plans its carried part the same way.
- Any other revert keeps the plan: the cast's own simulation reports it.
- The log scan of approvals is not used unless simulation proves unreliable.

## Alternatives

- **Read each owner's approval from the logs before planning:** a scan per owner on every vote.
- **One redemption per voice:** more gas and more user operations.
- **Ask the delegate:** a choice with one sensible answer.

## Consequences

- A failing batch costs one simulation per cast voice, once per refused round.
- The caster sees `not-approved` once the vote panel lists that reason (step 5: `useDelegateVote`
  shows a fixed list of reasons).
