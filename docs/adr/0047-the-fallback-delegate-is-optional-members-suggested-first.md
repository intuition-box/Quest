# 0047 - The fallback delegate is optional; members are suggested first

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** the "must always have named, never removed" rule (spec G8, CONTEXT
"Fallback delegate"); ranking by participation alone (ADR 0031)
**Triggered by:** call with Jérémy, 2026-12-05 (delegation open to anyone, the UI suggests
approved members first); user, same evening

## Context

The spec made naming a fallback delegate a mandatory onboarding step. Only members' votes pick
the winner, and anyone may be a delegate.

## Decision

The fifth onboarding step and the Delegation page suggest delegates in this order: approved
members (`useQuestMembers`), then other accounts by participation; search accepts any address
(the existing `AccountPicker`). Naming one is optional and can be skipped, changed or revoked.

## Alternatives considered

- **Mandatory fallback** - forces a choice on users who want to vote themselves.

## Consequences

**Positive:**
- Reuses `AccountPicker`, which already marks members and nominees.

**Negative:**
- A user who skips it and does not vote leaves their voice unused.

## References

- Spec: `spec-liquid-voting.md` ch. 5.1, 5.3
- Code: `apps/quest/app/components/quest/AccountPicker.tsx`, `apps/quest/app/lib/quest/standings.ts`
- Related ADR: 0031
