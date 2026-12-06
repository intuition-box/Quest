# 0015 — The wallet revokes its voting account's delegations through the EntryPoint

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md` "Delegations", step 4; `apps/quest/app/lib/delegation/revocation.ts`

## Context

Revocation is `DelegationManager.disableDelegation`, called by the delegator (ADR 0004). A
relay's delegator is the carrier's wallet, which calls it directly. A delegation's delegator is
the owner's voting account, a HybridDeleGator: its `disableDelegation` and `execute` are
`onlyEntryPoint` or `onlyEntryPointOrSelf`, and its self-delegation cannot reach the
DelegationManager, since `QuestVoteEnforcer` only lets it call the MultiVault (ADR 0005). No
bundler runs on 13579, and ADR 0003 keeps voting free of bundlers and user operations.

## Decision

- To revoke delegations of its voting account, the wallet signs one user operation for the
  account (EIP-712 `PackedUserOperation` on the account's own domain, the SDK's
  `signUserOperation`): a batch `execute` of one `disableDelegation` per delegation, at the
  account's EntryPoint nonce (key 0), with zero fees and fixed gas limits.
- The wallet sends `EntryPoint.handleOps([op], wallet)` itself, as an ordinary transaction, and
  pays its gas. The voting account prefunds nothing and its TRUST stays whole.
- Before signing, each `disableDelegation` is simulated from the delegator; after sending, the
  outcome is read from `UserOperationEvent.success` and `UserOperationRevertReason`, since the
  outer transaction succeeds even when the account's call reverts.
- A relay is revoked by the carrier's wallet calling `disableDelegation` directly.
- Ported from PR #17, where it was fork-tested on 13579; the fork test of step 4 runs it again.

## Alternatives considered

- **A bundler**: none runs on 13579; it would be a service to operate and pay.
- **A standard caveat letting the self-delegation call the DelegationManager**: every
  self-delegation would sign one more target and method, widening what a stolen signature does.
- **Leave delegations unrevocable until expiry**: ADR 0004 makes revocation native.

## Consequences

- Revoking an owner's delegation costs two popups: the user operation's signature, then the
  `handleOps` transaction.
- This is a user operation, but not for voting and with no bundler; the rule against user
  operations for voting stands.
