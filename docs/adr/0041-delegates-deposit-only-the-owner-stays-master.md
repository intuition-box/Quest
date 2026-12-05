# 0041 - Delegates deposit only; the owner stays master of their vote

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0025, 0026, 0027 (and restores the rule of 0024)
**Triggered by:** call with Jérémy, 2026-12-05; confirmed by the user ("on prend tout du nouveau design")

## Context

ADRs 0025-0027 let a delegate who voted a voice redeem what delegations deposited on it, with
per-term counters and a net budget per quest kept in `QuestScope`. Jérémy's product rule is
simpler: the owner always controls their vote, in every phase, and may change or withdraw what a
delegate cast; a delegation only ever gives the right to deposit. A delegate who cast a vote
cannot change it afterwards.

## Decision

A voice delegation and every relay allow `deposit` and `depositBatch` only
(`AllowedMethodsEnforcer`). Only the self-delegation allows `redeem` and `redeemBatch`, so only
the owner's wallet withdraws, at any time, including positions a delegate opened. `QuestScope`
keeps no redemption counter and no net budget.

## Alternatives considered

- **Delegates redeem what delegations deposited (ADR 0025-0027)** - lets a delegate fix a vote,
  but costs three counters, a net budget and a reentrancy guard in the caveat, and the owner
  loses the last word.

## Consequences

**Positive:**
- The caveat drops its counters, budget and execution bookkeeping; the audit surface shrinks.
- The owner can always undo a delegate's vote from the normal vote screen.

**Negative:**
- A delegate who made a mistake cannot fix it; only the owner can.

**Neutral (worth knowing):**
- Withdrawn TRUST returns to the owner's wallet, not the voting account (ADR 0020).

## References

- Spec: `spec-liquid-voting.md` ch. 5.3, 5.5
- Related ADR: 0020, 0024, 0025, 0026, 0027, 0042
