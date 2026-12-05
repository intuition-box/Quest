# 0040 - Revocation: a relay by wallet transaction, a voice by a user operation the wallet sends itself

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3; ADR 0030 (negative consequence), ADR 0038 (superseded fallbacks).
Ported from branch `feat/voice-delegation` to the MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, which was never merged, when a voted voice
stayed under a lock until the end of phase 2 (ADR 0003, 0023). This version keeps its number:
the revocation mechanics are unchanged; what revocation means for a voice on a quest follows the
cast flag (ADR 0042, spec ch. 5.5).

Revocation is native (spec ch. 5.5): the delegator calls `DelegationManager.disableDelegation`
and every chain holding that delegation is refused (`CannotUseADisabledDelegation`). Who the
delegator is decides how (ADR 0030):

- a relay's delegator is the carrier's wallet, an EOA;
- a voice delegation's delegator is the owner's voting account. `DeleGatorCore.disableDelegation`
  is `onlyEntryPointOrSelf`, and every other path out of the account (`execute`) is
  `onlyEntryPoint`. The self-delegation cannot help: its caveats allow MultiVault calls only.

No bundler runs on 13579 (ADR 0002). ADR 0002 rejected self-bundled user operations for
voting, where one popup per quest matters; a revocation is rare.

ADR 0038 left one more duty here: a fallback the owner replaced stays redeemable on chain until
it is disabled, so an old delegate bypassing the app could still vote with it.

## Decision

- **A relay** is revoked by one plain transaction from the carrier's wallet:
  `disableDelegation(relay)` on the DelegationManager (`buildRevokeRelayCall`).
- **A voice delegation** is revoked by a user operation of the owner's voting account that the
  owner's wallet sends itself to `EntryPoint.handleOps` (v0.7, canonical address), as its own
  beneficiary:
  - the operation's call is one `execute(BatchDefault, …)` of `disableDelegation` calls on the
    DelegationManager, so one operation disables one or several delegations; at the
    account's EntryPoint nonce, key 0 (`buildRevocationUserOp`);
  - the wallet signs it with the SDK's `signUserOperation` (EIP-712 `PackedUserOperation` on the
    `HybridDeleGator` domain of the voting account), the same popup kind as a delegation
    (`signRevocationUserOp`);
  - **the operation asks no fee** (`maxFeePerGas = maxPriorityFeePerGas = 0`): the required
    prefund is zero, so the voting account pays nothing and leaves no deposit on the EntryPoint;
    the wallet pays its own `handleOps` transaction like any other;
  - gas limits are set, not estimated, with wide margins (verification 200k, call 50k + 100k per
    delegation), and the outer transaction carries an explicit gas limit (`buildHandleOpsCall`);
  - before signing, `preflightRevocation` simulates each `disableDelegation` from the delegator
    (`eth_call`), surfacing `AlreadyDisabled` or `InvalidDelegator`; after the transaction,
    `revocationOutcome` reads `UserOperationEvent.success` and `UserOperationRevertReason`, since
    `handleOps` succeeds even when the account's call reverts.
- **Replacing the fallback** disables the previous one. `fallbacksToDisable(ctx, owner, newHash)`
  answers `pending` until the new fallback is indexed and is the owner's current fallback
  (ADR 0038), then lists every other fallback the owner published from their voting account
  that is not disabled yet. The hook sequences: sign the new fallback, publish it, wait for
  `ready`, then revoke the listed ones in one user operation. A failed or skipped last step
  leaves the old fallback superseded in the app, as before this ADR.

## Alternatives considered

- **Self-bundled operation with real fees** (Liquid-Voting ADR 0010) - the voting account
  prefunds from its TRUST, the unused part stays deposited on the EntryPoint where only another
  user operation can withdraw it, and the wallet is refunded the gas as beneficiary. Same
  outcome, more moving parts, TRUST stranded.
- **A bundler or a relayer** - none runs on 13579; a relayer would be Intuition.box acting for
  the user (spec ch. 3 non-goals).
- **Revoke only in the app** (drop the delegation from local views) - the delegate could still
  redeem; G5 needs the chain to refuse.
- **Disable the previous fallback before publishing the new one** - an owner whose publication
  then fails is left without a fallback.

## Consequences

**Positive:**
- G5 is checked on a 13579 fork against the real framework (`voice-delegation.fork.test.ts`):
  on the old branch for the mechanics, on this branch once `QuestScope` MVP is merged.
- Revoking never spends the voting account's TRUST.
- One operation can revoke every previous fallback at once.

**Negative:**
- An owner's revocation takes two popups: sign the operation, send the transaction.
- Anyone holding the signed operation can submit it first; it then lands anyway, which is the
  owner's intent, and the owner's own transaction fails on the used nonce.
- The fallback replacement is two steps in the app, with a window in which both fallbacks are
  live on chain while the indexer catches up.

**Neutral (worth knowing):**
- A zero-fee operation is valid for the EntryPoint; only bundlers refuse them, and none is used.
- Revocation does not touch the cast flag (spec ch. 5.5). Revoked before a delegate cast the
  voice on a quest: the voice is free, the owner votes it, or another delegation casts it. Revoked
  after: the positions stay on the owner's wallet, the owner edits or withdraws them through the
  self-delegation as any other vote, and no delegate may cast the voice again on that quest.

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G5), 5.3, 5.5
- Rule: `.claude/rules/metamask-delegation.md` (revocation is native)
- Code: `apps/quest/app/lib/delegation/revocation.ts`, `published-delegations.ts`
- Related ADR: 0002, 0030, 0036, 0038, 0041, 0042
