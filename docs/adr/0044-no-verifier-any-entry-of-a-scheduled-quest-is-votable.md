# 0044 - No verifier: any entry of a scheduled quest is votable

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0006; the verifier parts of 0016 and 0017
**Triggered by:** user answer, 2026-12-05, after the schedule moved on chain (ADR 0043)

## Context

ADR 0006 had a verifier activate quests and validate entries with positions. Once the quest
admin writes the schedule in `QuestScope` (ADR 0043), a quest is active by having a schedule;
the verifier would only validate entries, which the current app does not do (anyone submits an
entry with `(entry, best of, quest)`).

## Decision

There is no verifier. A delegated deposit passes on any term that is `(entry, best of, quest)`
or its counter-triple, for a quest that is in the collection (`(quest, best of, Intuition.box
Quest)` exists) and has a schedule in `QuestScope`. The terms no longer carry a verifier.

## Alternatives considered

- **The admin validates each entry with a position** - one transaction per entry; spam entries
  would be blocked, but the app has none today.

## Consequences

**Positive:**
- One role (the quest admin), no positions to maintain, fewer reads per vote.

**Negative:**
- A delegate can put a voice on any entry of the quest, a spam entry included; the owner can
  withdraw it.

## References

- Spec: `spec-liquid-voting.md` ch. 5.5
- Related ADR: 0006, 0016, 0017, 0043
