# 0031 - Delegation flows: a Delegation page, the fallback delegate at onboarding, the voice notice on the vote page

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decisions before step 3

## Context

Step 3 (spec ch. 6) adds voice delegations, relays, the fallback delegate and revocation, and
ADR 0029 asks the app to show an owner where a delegate placed their voice. Each is a user flow.

## Decision

- **Delegation page** (`/app/delegation`, in the existing navigation): whom I delegate to, the
  voices I carry, relays, revocations, built from existing components.
- **Fallback delegate**: the fifth step of the voting-account setup card, with the existing
  `AccountPicker` (suggestions by participation, the number of quests voted, plus search).
  Voting waits until it is set.
- **Voice notice** on the quest vote page: a discreet line, "Your voice is delegated to B", and
  once B has voted, "Cast by B" with B's split.
- **Receiving a voice** needs no action (ADR 0030).

## Alternatives considered

- **Delegation on the vote page or the Members page** - a delegation covers every quest, not one.
- **Fallback delegate after the first vote** - lighter arrival, but voting before naming one.
- **The notice on the Delegation page only** - the owner would not see it where they vote.

## Consequences

**Positive:**
- One place to manage delegations; the owner sees their voice where they would vote.

**Negative:**
- Onboarding gains a fifth step.

## References

- Spec: `spec-liquid-voting.md` ch. 5.1, 5.3
- Related ADR: 0014, 0029, 0030
