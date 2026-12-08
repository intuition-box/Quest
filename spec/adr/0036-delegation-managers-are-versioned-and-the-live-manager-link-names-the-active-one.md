# 0036 — Delegation managers are versioned; the live manager link names the active one

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Amends:** 0032 (the DM's "fixed salt"), `spec/plan/delegation-manager.md` ("Accounts", "Delegate, relay, revoke", "Reading and attribution")
**Details:** `contracts/SECURITY_REVIEW.md` (Medium "a stolen browser key controls the DM"; `test_Fork_StolenKeyRemovesTheWallet_WalletStillKillsEverything`; stress test S13 on 13579)

## Context

A DM is a `MultiSigDeleGator` with threshold 1, so each signer acts alone. A stolen browser key can
remove the wallet from the DM's signers (fork test, then on 13579). The owner's TRUST stays safe:
the wallet disables its manager link through the voting account, which the key cannot touch. But
with one fixed salt the DM's address is the wallet's forever: the hijacked DM keeps the voices
others delegated to it until each delegator revokes, and the owner can never receive voices at a
clean address again.

## Decision

- **The DM salt carries a version.** `salt = keccak256("quest.delegation-manager.v<n>")`, `n` from 1.
  DM v`n` of a wallet is the SimpleFactory CREATE2 address of the ERC1967Proxy to
  `MultiSigDeleGatorImpl` initialized with `[wallet]`, threshold 1, under that salt. Moving to a new
  DM is deploying v`n+1`: a different address, with the wallet as its only signer until it adds a key.
- **The active DM is the one the wallet's live manager link names.** A manager link is signed by
  the wallet through its voting account; the browser key cannot sign or move it (ADR 0033, fork
  and stress tests). The active DM of a wallet is the delegate of its manager link that is published
  and not disabled on the DelegationManager; with no such link (not onboarded yet), it is DM v1.
  Nothing is inferred from a DM's signer set, which a thief can change.
- **Moving DM is "revoke everything" plus a new link.** The wallet disables the old manager link,
  deploys DM v`n+1`, adds a new browser key and signs a manager link to it.
- **Delegators are warned.** For each delegation it holds, the app compares the delegate DM with
  the delegate wallet's active DM; when they differ it shows "<name> moved to a new account:
  delegate again", with the action to sign a new delegation.
- **No contract change.** The enforcer does not know DM addresses beyond the `manager` its terms
  name.

## Alternatives considered

- **One fixed salt (ADR 0032)**: a stolen key loses the DM's address for good.
- **Infer the active DM from the chain** (the first version whose signers still include the
  wallet): a thief can add the wallet back to the stolen DM, or fight it signer by signer, so the
  inference can be steered by the attacker.
- **A higher threshold for signer changes**: `MultiSigDeleGator` has one threshold for every
  operation, so it would bring the wallet's popup back to every delegation.

## Consequences

- Finding the active DM of a wallet reads its published manager link and one `disabledDelegations`
  call; services build it once (step 4).
- Delegations that name an old DM stop being usable once the old manager link is disabled; the
  warning turns that into a visible action rather than a silent loss.
- The stress-test DMs on 13579 used the salt `keccak256("quest.delegation-manager")` (ADR 0035);
  they are not v1 under this rule and are left unused.
