# 0058 — Step 4 is proven on test quests and replayed on Jeremie's quests

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/scripts/e2e-testnet.ts`; `contracts/SECURITY_REVIEW.md` ("Step 4 testnet run")

## Context

The user wants testnet runs on Jeremie's published quests, so that the tests add activity to the
app. On 2026-12-08 the only quests with entries are "Give actionable feedback" (delegation window
closed on 2026-12-07) and "Implement a feedback" (window from 2026-12-12 00:00 UTC to 2026-12-14
23:59:59 UTC). Own votes need no window; delegated and relayed votes do, and the delivery is due
before 2026-12-10.

## Decision

- Own votes run on "Implement a feedback" now (test wallets 3 to 8, through their DAs).
- Delegated and relayed votes are proven before 2026-12-10 on the test quests Y and Z, whose
  windows are open, and replayed on "Implement a feedback" once its window opens
  (`--delegated=IMPL:<entry>` with a fresh state).
- Nobody creates or moves schedule triples to open a window.

## Alternatives considered

- **Wait for 2026-12-12**: the delegated votes would be shown on chain only after the deadline.
- **Ask Jeremie to schedule a quest earlier**: depends on his time before the deadline.

## Consequences

- The step 4 run on 13579 passed on 2026-12-08 (own votes on Jeremie's quest, delegated votes on
  test quests); the replay on "Implement a feedback" is a task for 2026-12-12.
