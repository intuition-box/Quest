# 0046 — A vote through the delegation account is simulated from it first

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/redemption.ts`, `vote.ts`; ADR 0032 (user operations sent by the key)

## Context

A vote through the delegation account is a user operation the browser key signs and submits to
the EntryPoint. When the redemption reverts inside the operation, `handleOps` still succeeds and
only logs the reason. A dry run of `handleOps` therefore does not show why a vote would fail. Every
flow must surface its revert reason (`.claude/rules/metamask-delegation.md`).

## Decision

- **Before signing**, the app simulates `DelegationManager.redeemDelegations` with an `eth_call`
  from the DA, the method the 13579 stress test used for every revert reason. A revert returns its
  decoded reason and nothing is signed or sent.
- **The call gas** of the user operation is 500,000 plus 1,000,000 per chain, from the stress test
  (8 relayed voices used 4,072,745 gas). The fork suite checks it on executions with many terms.
- **A disabled delegate link** reports the existing `revoked` reason: for the delegator the voice
  stops as if revoked (ADR 0039).

## Alternatives considered

- **Dry run of `handleOps`**: hides the account's revert reason.
- **Gas estimation per vote**: `eth_estimateGas` of `handleOps` with an unsigned operation fails
  on the signature check; a fixed formula needs no signature.

## Consequences

- A vote costs one extra read before the popup-free send.
- The gas formula moves if the fork suite finds an execution it does not cover.
