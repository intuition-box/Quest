# 0064 — The two manager designs are shown side by side to Jeremie

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Supersedes:** ADR 0062 (the port of PR #32's UI) and ADR 0063 points 1 and 4

## Context

ADRs 0062 and 0063 planned to port PR #32's UI onto PR #35's services in step 5. The user
decided against adapting anything now: the value is in Jeremie seeing how the two designs differ,
built independently from the same brief (his autonomous agent's PR #32, our PR #35).

## Decision

- We do not port, rebase or adapt PRs #32-#34 now.
- The report to Jeremie lays the two designs side by side, point by point: the manager link's
  bound, the delegation terms and the delegate link, key loss and revocation, popups and gas,
  publication and attribution, testnet state, UI, the first-vote deployment. Each point states
  what each PR does and its consequence, with our recommendation.
- ADR 0063's other points (2, 3, 5, 6, 7) stand as our positions in that report.
- What step 5 takes from PR #32 is decided after Jeremie answers.

## Alternatives

- Port PR #32's UI now (ADR 0062): settles the outcome before Jeremie has compared the designs.

## Consequences

- Step 5's scope waits on Jeremie's answer for the PR #32 part.
