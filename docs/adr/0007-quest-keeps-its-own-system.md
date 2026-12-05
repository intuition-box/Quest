# 0007 - Quest keeps its own system where it differs from Mission 11

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decision after reading the Mission 11 brief

## Context

The Mission 11 bounty (production liquid democracy, not assigned to us) asks for domain-scoped
delegations resolved by traversing `is a sub-domain of`, a subgraph snapshot hash taken at
delegation time, and a delegation factory contract. Quest is heading in the same direction but
was designed around weekly quests.

## Decision

Quest keeps its own design wherever it differs: delegations are scoped by quest collection,
not by domain traversal; activation and validation are the verifier's positions read live, with
no snapshot hash; delegations are signed off-chain and redeemed directly, with no factory.

## Alternatives considered

- **Adopt the Mission 11 mechanics now** - more machinery than a weekly quest needs before the
  2026-12-10 deadline, and the threat the snapshot hash addresses (an edge added after
  delegation) does not exist without domain traversal.

## Consequences

**Positive:**
- A smaller contract and a shorter path to production.

**Negative:**
- Moving Quest to domain-scoped delegation later would need a new caveat and re-signed
  delegations.

## References

- Brief: `docs/notes/mission-11.md` (local)
- Related ADR: 0006
