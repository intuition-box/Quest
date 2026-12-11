# 0062 — PR #32's UI is ported onto the delegation account services

**Status:** Accepted (user, 2026-12-08; to be confirmed with Jeremie)
**Date:** 2026-12-08
**Details:** PR #32 (Jeremie, delegation account on PR #27), PR #35 (this branch); ADRs 0032-0061

## Context

PR #32 and PR #35 both add a delegation account per wallet, with incompatible designs:

- PR #32 links the voting account to a `HybridDeleGator` manager with stock enforcers only
  (AllowedTargets, AllowedMethods, AllowedCalldata). A stolen browser key can then deposit the
  whole budget on any MultiVault term, credited to the owner; PR #32's own fork test shows it.
- PR #32 keeps the 96-byte delegation terms, so a voice does not stop when the delegate's manager
  link is disabled (ADR 0039). It has no revoke-everything, key replacement or takeover handling,
  no manager versioning, and does not update resolution or the "cast by" attribution.
- PR #32 brings the UI: `VotingAccountSetup.tsx`, `MyDelegates.tsx`, the hooks
  `useDelegationManager` and `usePublishDelegation`, and deploys a delegate's delegation account during its
  first vote.
- A straight merge conflicts on 22 files; cherry-picking PR #32 onto PR #35 on 10, and its hooks
  do not compile against PR #35's services.

## Decision

PR #35's contract and services stay. PR #32's UI pieces are ported into step 5 of
`spec/plan/delegation-account.md`, with its hooks rewritten on PR #35's services. PR #32's
"the delegate's delegation account is deployed on its first vote" is adopted in step 5 if it fits the setup
plan (ADR 0056).

PRs #33 (delegate picker) and #34 (Discord notices) adapt to the v2 publication payload
(`decodeManagerPublication`, the payload's `to`) and to `creditedRedeemer` for redeemers.

## Alternatives

- **Keep PR #32**: simpler, no enforcer redeploy, but loses the enforcer bound on the manager link,
  the delegate link, recovery, versioning and attribution.
- **PR #35's contract under PR #32's services**: not a drop-in; the terms and accounts differ.

## Consequences

- Jeremie reviews this proposal before PR #32 is closed or rebased; his UI work is kept.
- Step 5 grows by the port of PR #32's components and hooks.
