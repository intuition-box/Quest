# 0013 - A vote is one `redeemDelegations` with one single-call execution per vault call

**Status:** Accepted (by the user, 2026-12-05)
**Date:** 2026-12-05
**Triggered by:** task A of `plan-dev.md`; framework behaviour found while building G1

## Context

Goal G1: one `redeemDelegations` moves every FOR and AGAINST stake of a split. The task
brief assumed a batch execution on the voting account (ERC-7579 `BatchDefault`, redemptions
then deposits). But both standard enforcers of the self-delegation
(`AllowedTargets`, `AllowedMethods`, v1.3.0) carry `onlySingleCallTypeMode` and `onlyDefaultExecutionMode`: a batch execution reverts
`CaveatEnforcer:invalid-call-type`. The fork test pins that revert.

`redeemDelegations(bytes[] contexts, bytes32[] modes, bytes[] executions)` runs each
`(context, mode, execution)` triple in turn, inside one transaction, and nothing stops the
same chain appearing twice.

## Decision

A vote is one `redeemDelegations` transaction sent by the wallet, with up to two entries, both
in `SingleDefault` mode, both redeeming the chain `[self-delegation]`:

1. `MultiVault.redeemBatch(wallet, …)` with value 0, when the split withdraws anything;
2. `MultiVault.depositBatch(wallet, …)` with value = Σ assets, when it stakes anything.

Withdrawals come first, as the app's wallet transactions do (`lib/intuition/multivault.ts`),
so a flip clears its old side before staking the new one. Slippage floors come from
`previewRedeem` / `previewDeposit`, 1% as there. Before the popup the call is simulated with `eth_call` from the wallet and a revert
surfaces its reason (enforcer string, framework or vault custom error).

## Alternatives considered

- **Batch mode** - refused by the standard enforcers (above).
- **`MultiVault.multicall`** - one execution, but its selector is not in `AllowedMethods`, and
  adding it would let a delegate call anything through it.
- **Two transactions** - breaks G1 (one popup).

## Consequences

**Positive:**
- G1 holds: on the fork, one transaction staked FOR on one entry and AGAINST on another, and
  a second one withdrew the AGAINST and staked FOR elsewhere; all shares on the wallet.
- Each execution emits its own `RedeemedDelegation`, which the resolution script reads.

**Negative:**
- `QuestScope` (task of step 2) must check `redeemBatch` and `depositBatch` calldata in single
  mode, every `termId` in the arrays, not one term per execution.
- A voice carried through a chain (step 3) costs one context per vault call, so up to two per
  voice.

**Neutral (worth knowing):**
- On v1.1.0, a redeem executed by the voting account pays the wallet (`receiver`), not the
  voting account: editing a split drains the voting account toward the wallet. ADR 0020
  decides to keep it that way and ask for a top-up. The fork test pins it.

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G1), 5.2
- Code: `apps/quest/app/lib/delegation/vote.ts`, fork test `voting-account.fork.test.ts`
- Related ADR: 0002, 0012, 0020
