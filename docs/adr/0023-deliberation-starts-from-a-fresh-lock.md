# 0023 - Deliberation starts from a fresh lock

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decision (Q46 of the 2026-12-05 grilling, confirmed after the QuestScope review)

## Context

The `QuestScope` lock gives a voice to its first user for the quest (ADR 0003). A voice a
delegate took in phase 2 would stay with that delegate through phase 3, so its owner, a jury
member, could not deliberate on it. The grilling had settled that deliberation is personal and
the lock resets for it; the spec did not say so.

## Decision

The lock holds through phases 1 and 2. Phase 3 uses a separate lock, keyed by
`(DelegationManager, quest, wallet)` for the deliberation stage, which only the owner can take,
since phase 3 admits only the owner's own redemptions (ch. 5.4).

## Alternatives considered

- **Keep the phase-2 lock through phase 3** - a delegate would hold a jury member's
  deliberation.

## Consequences

**Positive:**
- Every jury member deliberates on their own voice, whatever happened in phase 2.

**Negative:**
- The lock storage gains a stage dimension; one more test path per stage.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5
- Related ADR: 0003, 0004, 0008
