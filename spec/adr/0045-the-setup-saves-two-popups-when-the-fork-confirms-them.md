# 0045 — The setup saves two popups when the fork confirms them

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-manager.md` ("Setup"); ADR 0042 (the setup in one sequence)

## Context

The setup sequence (ADR 0042) deploys the delegation manager, adds the browser key as a signer,
sends the key its gas float and signs the manager link. Two changes of order would each save a
wallet transaction popup.

## Decision

The setup uses both, each kept only once a fork test shows it works:

1. **The gas float before the key is added**: the wallet sends the key its float first; the wallet
   then signs the `addSigner` user operation and the key submits it, so the wallet sends no
   transaction for it.
2. **The DM deployed by its first user operation**: the `addSigner` user operation carries the DM's
   `initCode`, so the EntryPoint deploys the DM and adds the key in one operation, with no separate
   deployment transaction.

## Alternatives considered

- **The order of the plan as written**: deployment, `addSigner`, float, link, one popup each.

## Consequences

- `account-setup.ts` plans the sequence in this order and the fork suite measures the popup count;
  a change that fails on the fork falls back to the plan's order, and the user is told.
- The key must hold its float before it submits the first user operation.
