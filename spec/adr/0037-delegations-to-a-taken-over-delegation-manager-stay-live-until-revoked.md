# 0037 — Delegations to a taken-over delegation manager stay live until revoked

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Corrects:** 0036 (its consequence "Delegations that name an old DM stop being usable once the old manager link is disabled")
**Details:** `docs/notes/FUTURE.md` ("Delegators recover their voice after a delegation manager is taken over"); `DelegationManager` v1.3.0 `redeemDelegations`

## Context

ADR 0036 lets a wallet whose browser key took over its DM move to DM v`n+1`, and stated that
delegations naming the old DM stop being usable once the old manager link is disabled. That is
wrong. Disabling Max's manager link stops the chains rooted at Max's voting account. A friend's
delegation runs from the friend's DM to Max's old DM under the friend's own manager link: its chain
never passes through Max's manager link, so whoever holds Max's old DM can still redeem it, within
the friend's cap, domain and the window, until the friend revokes it.

## Decision

- **The correction stands as above.** A delegator's voice given to a DM that was taken over stays
  usable by its holder until the delegator revokes that delegation.
- **v0.1 keeps ADR 0036 as decided:** versioned DMs, the active DM named by the wallet's live
  manager link, and the in-app warning "<name> moved to a new account: delegate again", which now
  also prompts the delegator to revoke the old delegation.
- **Recovery beyond the warning is later** (user, 2026-12-08): automatic follow by the delegator's
  browser key, notifications (Discord or other) to the old DM's delegators, and Intuition triples as
  the registry of active DMs are recorded in `docs/notes/FUTURE.md`.
- **No registry read by the enforcer.** An open (`ANY_DELEGATE`) delegation would let any DM relay
  under it (`DelegationManager` checks a relay's delegator against the parent's delegate only when
  that delegate is an address), and the parent link's enforcer sees only the final redeemer.

## Alternatives considered

- **Automatic follow now**: validated in principle by the user, then deferred with the other
  recovery measures.
- **A registry read by the enforcer**: needs relays redesigned in the enforcer; out of scope.

## Consequences

- The window of exposure after a takeover is the time each delegator takes to see the warning and
  revoke; the delegator's cap, domain and the quest window bound what the holder can do.
- Step 4 builds the warning's check (delegate DM versus the delegate wallet's active DM); the
  revocation it prompts is the existing per-delegation revoke, signed by the browser key.
