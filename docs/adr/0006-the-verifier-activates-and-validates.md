# 0006 - The verifier activates quests and validates entries

**Status:** Accepted (triggers, manual or automatic, to be set with Jérémy)
**Date:** 2026-12-05
**Triggered by:** user decisions (Q9, Q14, Q19, Q49)

## Context

Anyone can create the triples a quest and its entries are made of. A delegation must only reach
quests and entries Intuition.box recognises, and that recognition must be readable on chain at
redemption time.

## Decision

An account funded by Intuition.box, the verifier, activates a quest by taking a position on
`(quest, best of, Intuition.box Quest)`; from then on the quest's dates are official. It
validates an entry by taking a position on `(entry, best of, quest)`; only validated entries are
votable. `QuestScope` checks both positions live at each redemption.

## Alternatives considered

- **Triple existence alone** - anyone can create a triple between signing and redemption.
- **Unvalidated entries are votable** - spam gets no votes anyway, but the user chose
  validation.
- **A quest admin role distinct from the verifier** - dropped; only the verifier remains.
- **A subgraph snapshot hash at delegation time** (Mission 11) - not needed: Quest scopes by
  collection and reads the verifier's positions live (ADR 0007).

## Consequences

**Positive:**
- One on-chain authority, the same check for quests and entries.

**Negative:**
- The verifier key is a trusted component: its compromise or a withdrawn position mid-quest
  must be covered in the security review.
- Each entry needs a verifier action before it can receive votes.

## References

- Spec: `spec-liquid-voting.md` ch. 5.6
- Related ADR: 0004, 0007
