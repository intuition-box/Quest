# 0004 - Three phases per quest, with per-quest dates

**Status:** Accepted (default durations to be set with Jérémy)
**Date:** 2026-12-05
**Triggered by:** user decisions (Q45, Q46, edit of the design note for Jérémy)

## Context

The mandatory fallback delegate combined with "first voter takes the voice" (ADR 0003) lets a
delegate take a voice before its owner had a chance to vote. The 2026-12-04 meeting proposed
phases to order votes.

## Decision

Each quest runs three phases: (1) direct votes, where only the voice's owner may vote
(redeemer = owner's wallet); (2) delegates, where the owner or any delegate in a chain may
vote, first come; (3) deliberation, where jury members adjust their own voice, without
delegation. Phase dates are per-quest parameters made official by the verifier's activation
(ADR 0006); durations vary per quest.

## Alternatives considered

- **One day per delegation level** (the meeting's first idea) - the caveat would need to know
  a chain's depth, which a delegate could misreport.
- **A late window for the fallback delegate only** - solves the fallback case only; the user
  preferred phases for everyone.

## Consequences

**Positive:**
- An owner always gets the first chance to vote; the caveat tells a direct vote from a
  delegated one by comparing redeemer and receiver.

**Negative:**
- Whether an owner who skipped phase 1 may still vote in phase 2 is open (spec Q3; the spec
  assumes yes, first come).

## References

- Spec: `spec-liquid-voting.md` ch. 5.4
- Related ADR: 0003, 0005, 0006
