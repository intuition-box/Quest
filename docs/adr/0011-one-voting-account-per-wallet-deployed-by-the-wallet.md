# 0011 - One voting account per wallet, deployed and set up by the wallet's own transactions

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** task A of `plan-dev.md` (spec ch. 5.1 steps 1-4)

## Context

Spec ch. 5.1 has the app derive the wallet's `HybridDeleGator`, the wallet fund it with at
least 1 TRUST, approve it on the MultiVault and sign the self-delegation. No bundler runs on
13579 (ADR 0002), so an account with no code cannot deploy itself through a user operation.
Delegation rules: signed delegations and account addresses live in local storage, never in
code.

## Decision

- **Address**: `HybridDeleGator` with the wallet as sole EOA owner (no passkeys) and deploy
  salt `0x`, computed with the SDK's `getCounterfactualAccountData` against the canonical
  `SimpleFactory`. A wallet has exactly one voting account, recomputable anywhere, so the
  address is derived, never stored.
- **Deployment**: the wallet sends the factory call itself (`to: SimpleFactory, data:
  factoryData`), an ordinary transaction.
- **Funding**: a plain TRUST transfer from the wallet. Onboarding requires a balance of at
  least 1 TRUST (`LOW_BALANCE`); once the self-delegation exists, a balance under 1 TRUST is a
  warning, not a blocking step.
- **Approval**: the wallet sends `MultiVault.approve(votingAccount, 3)` (BOTH). The vault has no
  getter for approvals, so the approval in force is read as the last
  `ApprovalTypeUpdated(sender = votingAccount, receiver = wallet)` log.
- **Storage**: a signed self-delegation is kept in `localStorage` under
  `quest:self-delegation:<chainId>:<redeemer>:<owner>`: the redeeming wallet and the voice
  owner, equal for the wallet's own and distinct for each leaf it signs for a carried voice
  (ADR 0022), so a leaf never overwrites or shadows the wallet's own. It is validated with
  zod on read, and dropped if its delegate is not the redeeming wallet, its delegator is not
  the derived account, or its `AllowedTargets` is not the configured vault.
- Every write is simulated with `eth_call` first, so a revert shows its reason before the
  wallet popup.

## Alternatives considered

- **A salt per wallet chosen by the app, stored** - allows several accounts per wallet, which
  nothing in the spec asks for, and makes the address depend on storage.
- **Deploy through a user operation** (Mission 10) - needs a bundler or a self-bundled
  `handleOps`; ADR 0002 rejected both for voting.
- **Track the approval in local storage only** - a revocation made elsewhere would go unseen.

## Consequences

**Positive:**
- Same address on every device; clearing storage loses only the signature, which can be
  signed again.
- Onboarding is four wallet popups: deploy, fund, approve, sign.

**Negative:**
- Reading the approval scans the vault's logs from block 0 (filtered by both indexed
  addresses); cheap today on 13579, to watch as the chain grows.
- A self-delegation signed on one device is not on another until signed there too.

## References

- Spec: `spec-liquid-voting.md` ch. 5.1
- Code: `apps/quest/app/lib/delegation/voting-account.ts`, `storage.ts`
- Related ADR: 0001, 0002, 0010
