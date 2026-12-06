# 0013 — Quest delegations carry `QuestVoteEnforcer` and an optional expiry, nothing else

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md` "Delegations", step 4; `apps/quest/app/lib/delegation/delegations.ts`, `self-delegation.ts`

## Context

Step 1 signed the self-delegation with the standard `AllowedTargets(MultiVault)` and
`AllowedMethods(deposit, depositBatch, redeem, redeemBatch)`, before `QuestVoteEnforcer`
existed. The earlier delegation series (PR #17) added `ValueLte(1 TRUST)` and a deposit-only
`AllowedMethods` on every delegate link. `QuestVoteEnforcer` now checks all of that itself
(ADR 0005, check 1: single default-mode call, MultiVault target, one of the four vote methods,
receiver; check 5: deposit only and the cap for a delegate). ADR 0003 asks the self-delegation to
carry the enforcer; ADR 0004 names `TimestampEnforcer` for the expiry.

## Decision

- Every Quest link, the self-delegation, a delegation and a relay, carries `QuestVoteEnforcer`
  first, with `(wallet, domainId, capPerQuest)`, and, only when the delegator sets an expiry,
  the standard `TimestampEnforcer` second with terms `(after = 0, before = expiresAt)`. No
  `AllowedTargets`, `AllowedMethods` or `ValueLte`: the enforcer is the one place each check
  lives.
- The self-delegation of the Quest form signs `wallet = owner`, `domainId = collection`,
  `capPerQuest = type(uint256).max` (ADR 0008), no expiry.
- A relay keeps the owner's `wallet`; it keeps its parent's domain or narrows the collection to
  one quest, and keeps or lowers the cap. The builder refuses anything wider; the chain would
  refuse it anyway, since every link's caveats run.
- A delegate is never `ANY_DELEGATE`, the zero address, the delegator's own wallet or voting
  account, nor, for a relay, the voice's owner.
- The step 1 self-delegation builder and its `selfDelegationFits` stay as they are, and the app
  still builds that form: wallets on testnet hold it, and the enforcer is not deployed. The
  Quest form ships beside it (`buildQuestSelfDelegation`, `questSelfDelegationFits`); the vote
  builder accepts both. Moving wallets from one to the other is a user flow, left open.

## Alternatives considered

- **Keep `AllowedTargets` and `AllowedMethods` beside the enforcer**: defence in depth against
  an enforcer bug, at two more enforcer calls per link and per execution, and two more caveats
  the chain verification must match. The enforcer has 100% coverage and a fork suite; nothing
  is signed with it yet, so the choice is cheap to reverse before the first signature.
- **`TimestampEnforcer` as the first caveat**: an expired chain would fail a few reads sooner;
  the order changes nothing else.
- **Switch the app to the Quest self-delegation now**: every testnet wallet would be asked to
  sign again, before the enforcer it names exists on chain.

## Consequences

- Chain verification expects exactly `[QuestVoteEnforcer]` or
  `[QuestVoteEnforcer, TimestampEnforcer]` on every link.
- Wallets holding the step 1 self-delegation sign again once the app moves to the Quest form;
  how and when is to be decided with the user.
