# 0026 - The delegation cap is a net budget per quest, kept by QuestScope

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decision after ADR 0025

## Context

`NativeTokenTransferAmountEnforcer` counts TRUST sent over a delegation's whole life and never
counts down: under ADR 0025 a delegate who redeems for the owner and redeploys spends budget at
each readjustment, and the delegation wears out across quests (ADR 0021, negative). The user
wants the budget recredited by what the delegate's redemptions return to the owner's wallet, so
the delegate can move the owner's TRUST for the owner, within a limit, without the TRUST ever
reaching the delegate's wallet.

## Decision

Voice delegations and relays drop `NativeTokenTransferAmountEnforcer`. `QuestScope` terms carry
a budget (1 TRUST on voice delegations, none on self-delegations), and `QuestScope` keeps, per
`(DelegationManager, quest, wallet)`, the net amount delegates moved: a delegated deposit adds
its value, a delegated redemption subtracts what it returned to the owner's wallet, measured as
the wallet's balance change between `beforeHook` and `afterHook`. A delegated deposit that would
take the net amount above the budget reverts. The budget resets with each quest.

## Alternatives considered

- **The standard cumulative cap** (ADR 0021) - every readjustment spends budget; the delegation
  wears out.
- **A net budget over the delegation's whole life** - positions stay deposited when a quest ends
  (the owner redeems them, not the delegate), so the budget would still wear out.

## Consequences

**Positive:**
- A delegate readjusts freely within 1 TRUST net per quest; the delegation never wears out.
- The TRUST stays the owner's at every step: the vault pays the owner's wallet.

**Negative:**
- One more counter and one more balance read per execution in `QuestScope`; the cap is no longer
  audited framework code but ours, tested to the same standard.
- The returned TRUST lands on the owner's wallet, not the voting account: a delegate redeploys
  from what remains on the voting account until the owner tops it up (ADR 0020).

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G6), 5.3, 5.5
- Related ADR: 0020, 0021, 0025
