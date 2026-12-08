# 0061 — The carrier vote repeats the carrier's split

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/carrier-vote.ts`; ADRs 0013, 0052, 0059

## Context

ADR 0059 casts a carrier's own vote and the voices it carries in one operation. Building it left
three cases the ADR did not settle.

## Decision

- **The carried voices repeat the carrier's own split**, each scaled to its cap and its owner's
  budget, as the delegate planner already does (ADR 0013). One action cannot vote the own lines on
  one entry and the carried voices on another.
- **An own part short on budget does not hold back the carried voices**: the operation carries them
  alone and the wallet votes the own lines, as the own vote's fallback does. A blocked own part
  (ADR 0052) is handled the same way.
- **A float too low for the combined operation sends nothing through the DM**; the app shows the
  amount needed and held, as for any key operation.

## Consequences

- The own chain runs first in the call; the carried lines' minimum shares are read after the own
  deposits on the same term.
