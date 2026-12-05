# 0046 - Caveat set: QuestScope on the owner's delegations, a 1 TRUST cap per cast

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** the caveat table of spec ch. 5.3 (net budget of ADR 0026)
**Triggered by:** user, 2026-12-05 (keep a cap on what a delegate may move, signed in the delegation)

## Context

With one delegated cast per voice and quest (ADR 0042), a cap per execution is a cap per quest.
The framework ships `ValueLteEnforcer` (v1.3.0), which bounds the native value of one execution.
Every caveat of every link runs on a redemption, so the root link's `QuestScope` already sees
every cast of the voice, whichever relay carries it.

## Decision

| Delegation | Caveats |
| --- | --- |
| Self-delegation (voting account to own wallet) | `AllowedTargets` (MultiVault), `AllowedMethods` (deposit, depositBatch, redeem, redeemBatch), `QuestScope` |
| Voice delegation (voting account to the delegate's wallet) | `AllowedTargets`, `AllowedMethods` (deposit, depositBatch), `ValueLte` (1 TRUST), `QuestScope` |
| Relay (wallet to wallet) | `AllowedTargets`, `AllowedMethods` (deposit, depositBatch), `ValueLte` (1 TRUST) |

`QuestScope` terms are `abi.encode(wallet, collectionId)`. It treats an execution as the
owner's when the redeemer is `wallet`, as delegated otherwise.

## Alternatives considered

- **`QuestScope` on every link** - its flag would be set by the first link and refuse the next
  one in the same chain; the root's copy already covers the chain.
- **`NativeTokenTransferAmountEnforcer`** - its cap counts over the delegation's whole life,
  not per quest (ADR 0021).

## Consequences

**Positive:**
- Standard enforcers carry the cap and the methods; `QuestScope` keeps only what is specific to
  Quest.

**Negative:**
- Changing the 1 TRUST cap means re-signing.

## References

- Spec: `spec-liquid-voting.md` ch. 5.3
- Related ADR: 0012, 0021, 0026, 0030, 0042
