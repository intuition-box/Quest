# 0025 - A delegate redeems only what delegations deposited on the voice

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decision (option c), after ADR 0024

## Context

ADR 0024 kept the owner's positions out of a delegate's reach by forbidding delegate
redemptions. The vote is a percentage split (`StakeDistribution` sliders): lowering one entry
means redeeming shares, so a delegate holding a voice could not readjust it. The user wants a
delegate to readjust in percentages too, without ever touching the owner's own positions.
Shares on one triple are fungible, so the bound must be counted.

## Decision

`QuestScope` counts, per `(DelegationManager, quest, wallet, term, curve)`, the shares that
deposits redeemed by anyone but the owner added: it reads the wallet's shares before the
execution (`beforeHook`) and after it (`afterHook`) and adds the difference. A redemption whose
redeemer is not the owner's wallet passes only up to that count, which it then decreases. The
owner's redemptions are not bounded by it. Voice delegations allow `deposit`, `depositBatch`,
`redeem` and `redeemBatch` again (supersedes that part of ADR 0024).

## Alternatives considered

- **Delegates never redeem (ADR 0024)** - safe and simple, but a delegate cannot readjust a
  split.
- **Delegates redeem freely** - a delegate could unwind the owner's own positions.

## Consequences

**Positive:**
- A delegate readjusts the split both ways, within what delegations put in.
- The owner's own positions, wherever they were taken, stay out of a delegate's reach.

**Negative:**
- More state in `QuestScope`: about 20k gas on the first delegated deposit per term, and one
  more stateful path for the security review.
- The voice-delegation cap still counts cumulative TRUST sent: a redemption does not restore
  it, so each readjustment spends budget (ADR 0021).
- If the owner sells shares directly on the MultiVault, the count may exceed the shares left;
  the vault's own balance check then bounds the redemption.

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G4, G6), 5.3, 5.5
- Related ADR: 0003, 0020, 0021, 0024
