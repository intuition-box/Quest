# 0075 — Rescheduling earlier names the admins still holding a later schedule

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** PR #21 review, finding 8; `planDateSchedule` in `apps/quest/app/lib/quest/schedule.ts`

## Context

The enforcer and the app take the latest timestamp any admin holds (ADR 0002). A reschedule
redeems only the acting admin's earlier schedule (ADR 0011); an admin cannot redeem another's
shares. Moving a quest earlier therefore leaves another admin's later schedule in force.

## Decision

- `planDateSchedule` takes the indexer's schedule holders (`scheduleWitnessCandidates`) and returns
  `blockedBy`: every other admin still holding, read on chain (`getShares`), a schedule triple
  later than the date being set, with which date, its instant and the triple.
- The app shows them and tells the acting admin to ask them to redeem it. No contract change.

## Alternatives

- First scheduler owns the schedule: refuses legitimate co-admin edits.
- A new enforcer rule (latest created triple wins): a redeployment.

## Consequences

- The admin UI (step 5) passes `others` and shows `blockedBy`.
