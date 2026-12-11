# 0059 — A carrier votes its own voice and the voices it carries in one action

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/own-vote.ts`, `delegate-vote.ts`, `vote.ts`; `spec/plan/delegation-account-scenarios.md` (B3)

## Context

A member who carries other members' voices also votes its own. Both go through its delegation
account with no popup. The fork scenario B3 showed the contract accepts the carrier's own vote
(the manager link alone) and its carried votes in one `redeemDelegations` call, but no planner
combines them: `planDelegateVote` leaves the carrier's own voice out.

## Decision

- One action casts the carrier's own vote and the voices it carries, in one user operation.
- A step 4 service plans both together; step 5 shows one button.
- A refused own line blocks the own part whole (ADR 0052); carried lines the vault would refuse are
  skipped and named, as the delegate planner does today.

## Alternatives considered

- **Two actions**: the carrier votes twice for one decision and pays two operations.

## Consequences

- When the own part is blocked, the app says so and the carried part waits for the carrier's
  choice: send the carried votes alone, or fix the own line first.
