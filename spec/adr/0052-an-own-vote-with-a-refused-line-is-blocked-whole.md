# 0052 — An own vote with a refused line is blocked whole

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/own-vote.ts`; ADR 0033 (own votes through the manager link)

## Context

An own vote can cover several entries at once. The vault refuses a line when the wallet already
holds the other side of that entry (`MultiVault_HasCounterStake`), which also happens when a
delegate voted the opposite side with the owner's voice, since that deposit lands on the owner's
wallet. It also refuses a line below its minimum deposit. The delegate planner skips such lines;
the own vote could do the same or stop.

## Decision

- An own vote with one refused line is not sent at all. The app names each refused line and why,
  for a counter stake: "You hold FOR on X (cast by <delegate> for you): withdraw it first".
- The owner withdraws or changes the line, then votes again.

## Alternatives considered

- **Send the other lines and report the refused one**: removes a line the owner chose without
  asking, and hides a disagreement with the delegate.

## Consequences

- `planOwnVote` returns `blocked` with the refused lines; step 5 shows them and the withdraw
  action.
