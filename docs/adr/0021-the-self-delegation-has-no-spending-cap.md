# 0021 - The self-delegation carries no spending cap; voice delegations keep 1 TRUST

**Status:** Superseded in part by 0026 (the cap moves into QuestScope as a net budget per quest)
**Date:** 2026-12-05
**Triggered by:** user decision on the cumulative cap (session of 2026-12-05)

## Context

`NativeTokenTransferAmountEnforcer` counts the total native value spent under a delegation
hash over its whole life, not per quest. Spec ch. 5.2 gave the self-delegation the same caveats
as a voice delegation, 1 TRUST cap included: a wallet could then spend 1 TRUST in total on its
own votes, across every quest, before re-signing.

## Decision

The self-delegation carries every caveat of ch. 5.3 except `NativeTokenTransferAmountEnforcer`.
Voice delegations (voting account to voting account, and relays) keep the 1 TRUST cap. In a
chain `[C self-delegation, B → C relay, A → B]` the cap of `A → B` still bounds what C spends
from A's voting account: every link's caveats must pass.

## Alternatives considered

- **No cap anywhere** - a delegate could spend the whole voting account; rejected.
- **A per-quest cap checked in `QuestScope`** - no wear across quests, but more contract state.
- **A high cap on the self-delegation** - the same wear, later; a re-signature when it runs out.

## Consequences

**Positive:**
- The wallet votes with its own TRUST without limit or re-signature.

**Negative:**
- The self-delegation and voice delegations no longer share one caveat set: two term builders
  to test.
- The voice-delegation cap still wears across quests: a delegate who spent 1 TRUST of A's
  voting account needs a new delegation from A. To revisit if it bites.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.3
- Related ADR: 0002, 0020
