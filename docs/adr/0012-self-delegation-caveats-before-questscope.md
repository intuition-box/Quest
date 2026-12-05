# 0012 - The self-delegation's caveats until `QuestScope` exists

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** task A of `plan-dev.md`; `QuestScope` is built by another task (spec ch. 6 step 2)

## Context

Spec ch. 5.2: "The self-delegation goes from the voting account to its own wallet, with the
caveats of any voice delegation (ch. 5.3) except the spending cap: the wallet votes with its
own TRUST, and the framework's cap counts over the delegation's whole life (ADR 0021)."

The caveats of ch. 5.3 are `AllowedTargets(MultiVault)`, `AllowedMethods(deposit,
depositBatch, redeem, redeemBatch)`, `NativeTokenTransferAmount(1 TRUST)` and `QuestScope`.
Without the cap (ADR 0021) and before `QuestScope` is deployed, the self-delegation carries
the first two. Caveat terms are signed and immutable.

The Smart Accounts Kit 0.3.0 builds delegations from a `scope`, and its scopes add caveats of
their own: the `functionCall` scope (targets and selectors) always adds `ValueLte`, with
`maxValue: 0` by default, which would refuse every deposit since a deposit carries value.

## Decision

- Build the caveats with the SDK's `createCaveatBuilder`: `AllowedTargets` with the configured
  MultiVault, then `AllowedMethods` with the four vote selectors, nothing else. No SDK scope.
- No `NativeTokenTransferAmount` on the self-delegation (ADR 0021): the voting account's
  balance is the only bound, and the app refuses a vote it cannot pay before the popup.
- Every delegation gets a fresh 256-bit random salt (`crypto.getRandomValues`):
  `disableDelegation` blacklists a hash forever, so no two delegations may share one.
- When `QuestScope` lands, the wallet signs the self-delegation again with it added; the app
  treats a stored delegation without it as stale at that point. Until then the
  self-delegation is not scoped to quests: the wallet can deposit and redeem through it on any
  MultiVault term, always to its own credit.

## Alternatives considered

- **SDK `functionCall` scope with `valueLte` raised** - adds a caveat the spec does not list,
  and `ValueLte` bounds one call rather than the vote.
- **Wait for `QuestScope` before signing anything** - blocks step 1's check, which needs a
  vote through the voting account now.

## Consequences

**Positive:**
- The signed terms are exactly spec ch. 5.2: the ch. 5.3 set minus the cap, `QuestScope`
  pending.
- The wallet votes across quests and edits without wearing a cap or re-signing (fork test:
  1.5 TRUST staked through one self-delegation).

**Negative:**
- Every onboarded user signs a second time when `QuestScope` ships.
- Voice delegations (step 3) need their own term builder, with the cap.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.3, 5.5
- Code: `apps/quest/app/lib/delegation/self-delegation.ts`
- Related ADR: 0002, 0003, 0010, 0021
