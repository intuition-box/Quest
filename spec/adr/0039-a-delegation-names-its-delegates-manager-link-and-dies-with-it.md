# 0039 — A delegation names its delegate's manager link and dies with it

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Amends:** 0033 (terms), 0037 (exposure after a takeover), 0038 (the follow re-signs the new link)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`getTermsInfo`, `beforeHook`), `contracts/test/QuestVoteEnforcer.t.sol`, `contracts/test/fork/DelegationManager.fork.t.sol`

## Context

After a delegate's DM is taken over and the delegate moves to a new DM (ADR 0036), the voices
others gave to the old DM stay usable by its holder until each delegator's app follows (ADRs 0037,
0038). A registry read by the enforcer was rejected because a link's enforcer cannot see who relayed
in the middle of a chain. A delegation already names its delegate, though: its own signed terms can
carry what makes that delegate valid.

## Decision

- **Terms of 160 bytes** add `delegateLink`: `abi.encode(wallet, domainId, capPerQuest, manager,
  delegateLink)`. `delegateLink` is the hash of the delegate's manager link (the delegate's voting
  account to the DM the delegation names). Zero means no check. 96-byte and 128-byte terms keep
  their meaning (ADR 0033), with `delegateLink` zero.
- **The check.** When `delegateLink` is non-zero, every redemption through that link reverts
  `DelegateLinkDisabled(delegateLink)` if the calling DelegationManager reports it disabled
  (`disabledDelegations`). It runs before any other check, whoever redeems.
- **Effect.** When a delegate disables its manager link (revoke everything, or a move to a new DM),
  every delegation and relay naming that link stops at once, relays below it included. The
  delegator's app follows to the delegate's active DM and signs a new link hash (ADR 0038).
- **The app** puts the delegate's live manager-link hash in each delegation and relay it signs; for a
  delegate that has not onboarded (no manager link yet) it signs `delegateLink = 0`, and the follow
  adds the check once the delegate onboards.
- **Redeployment** of the enforcer on 13579, the manifest and the stress test re-run (user,
  2026-12-08).

## Alternatives considered

- **Follow only (ADR 0038)**: the voice stays usable by the holder of a taken-over DM until the
  delegator next opens the app; bounded (one deposit per quest, the cap, the domain, the window,
  shares on the delegator's wallet) but a vote can be misplaced meanwhile.
- **A registry read by the enforcer**: rejected in ADR 0037.

## Consequences

- One more `STATICCALL` per link that names a delegate link.
- The delegator chose the hash and signed it; the holder of the delegate's browser key can neither
  re-enable the delegate's manager link (only the delegate's wallet, through its voting account,
  controls it) nor change the delegator's terms.
- A delegate revoking everything without moving also stops the voices it received; the follow
  re-signs them when the delegate signs a new manager link.
