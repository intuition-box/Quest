# 0027 - An owner's redemption lowers the delegated share count

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** orchestrator review of ADR 0025; applies the user's rule that a delegate never
reaches the owner's own shares

## Context

ADR 0025 bounds a delegate's redemptions by the shares delegated deposits added, per voice,
quest, term and curve. It did not say what an owner's redemption does to that count. If nothing:
a delegate deposits (count = N), the owner redeems those shares directly, the owner stakes again
on the same term, and the delegate can then redeem up to N out of the owner's own new shares.

## Decision

When the owner's wallet redeems through `QuestScope`, the count becomes the lower of itself and
the shares the wallet still holds on that term and curve after the execution. A direct sale on
the MultiVault, outside `QuestScope`, is caught at the next delegated redemption: the count is
first capped to the wallet's current shares, then checked.

## Alternatives considered

- **Leave the count untouched** - the scenario above lets a delegate reach the owner's shares.
- **Reset the count to zero on any owner redemption** - also safe, but an owner trimming one
  entry would strip the delegate of all its room on it.

## Consequences

**Positive:**
- The user's rule holds in every order of moves: a delegate never redeems the owner's own shares.

**Negative:**
- One more share read on owner redemptions and on delegated redemptions.

## References

- Spec: `spec-liquid-voting.md` ch. 5.5 point 7
- Related ADR: 0025, 0026
