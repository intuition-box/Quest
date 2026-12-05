# 0020 - Redeemed TRUST returns to the wallet; the app asks for a top-up

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** step-0 fork probe (docs/notes/plan-dev.md) and user decision (option a)

## Context

On MultiVault v1.1.0 a redemption sends the assets to `receiver`
(`MultiVault._processRedeem`, `Address.sendValue(payable(receiver), assetsAfterFees)`). Checked on
an anvil fork of 13579, vault `0xF76d…C6c6`, 2026-12-05: after `approve(B, BOTH)` from wallet A,
a `redeem` sent by B with `receiver = A` paid 0.970 TRUST to A; B paid only gas. The voting
account redeems with `receiver = wallet` (ADR 0001), so every withdrawal made to edit a split
moves TRUST from the voting account to the wallet.

## Decision

Redemptions stay allowed through delegations, and the TRUST they free returns to the wallet.
The app watches the voting account's balance and asks the wallet to top it up whenever it drops
below 1 TRUST, the warning spec ch. 5.1 already plans.

## Alternatives considered

- **No redemption through delegations** - a split could only grow by new deposits; editing a
  vote would mean depositing on the other entries instead of withdrawing.
- **Redeem with the voting account as receiver** - the shares are the wallet's, and the vault
  burns them from `receiver`; the voting account holds none.

## Consequences

**Positive:**
- The TRUST stays the user's; nothing is locked in the voting account.

**Negative:**
- Editing a split drains the voting account; the user funds it again from the wallet.
- A delegate who withdraws a voice sends that TRUST to the owner's wallet, which is harmless to
  the owner.

## References

- Spec: `spec-liquid-voting.md` ch. 5.1
- Related ADR: 0001, 0021
