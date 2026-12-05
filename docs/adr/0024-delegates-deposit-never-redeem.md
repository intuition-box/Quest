# 0024 - A delegate deposits, never redeems; only the owner withdraws

**Status:** Superseded in part by 0025 (delegates may redeem what delegations deposited)
**Date:** 2026-12-05
**Triggered by:** contract-reviewer finding 6 on QuestScope; user decision

## Context

A delegate who takes a voice in phase 2 could call the MultiVault `redeem` through the chain and
burn any of the owner's shares on the quest's validated entries. The 1 TRUST cap does not bound
it: a redemption sends no value. Shares on one triple are fungible, so no scope can tell the
owner's own stakes (made in the app, on the Intuition portal or before the voting account) from
those the delegation made. The user wants delegations to act only within the quest system, as
the ontology diagram (`docs/quest-ontology.png`) scopes them, never on the owner's own
positions.

## Decision

Only the owner withdraws. Voice delegations and relays allow `deposit` and `depositBatch` only
(`AllowedMethodsEnforcer`); self-delegations also allow `redeem` and `redeemBatch`. `QuestScope`
also refuses any redemption whose redeemer is not the owner's wallet, so the rule holds even
for a delegation signed with a wider method list.

## Alternatives considered

- **Accept delegate redemptions** - a delegate could unwind the owner's positions, direct
  stakes included, and the owner pays exit and re-entry fees.
- **Let a delegate redeem only what delegations deposited** - fair, but `QuestScope` would track
  shares per voice, quest and term: more state and more risk before 2026-12-10.

## Consequences

**Positive:**
- A delegate can never touch a position the owner took; G6 gains a bound.
- Taking a voice costs a delegate at least one deposit (`minDeposit`).

**Negative:**
- A delegate edits a split by adding only (more FOR or AGAINST to offset), within the 1 TRUST
  cap; G4 holds fully for the owner, partly for a delegate holder.

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G4, G6), 5.3, 5.5
- Related ADR: 0003, 0020, 0021
