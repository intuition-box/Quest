# 0018 — Passing on carried voices: implementation choices

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Details:** ADR 0017; `apps/quest/app/lib/delegation/relay-plan.ts`, `carried-voices.ts`, `apps/quest/app/lib/hooks/useMyDelegations.ts`, `apps/quest/app/components/profile/MyDelegates.tsx`, `VoicesICarry.tsx`

## Context

ADR 0017 decides that saving "My delegates" passes on every carried voice, one relay per delegate
at the same split. Building it needed choices it leaves open: what "B's share for that delegate"
is when a delegate has two rows, which carried cap is split, when an existing relay counts as
unchanged, how relays are revoked, what the editor counts, and what "Pass on to my delegates"
does with an outdated relay.

## Decision

- **Framework check.** The DelegationManager v1.3.0 recovers an ECDSA signature for a delegator
  without code (`DelegationManager.sol` l. 164-170, `InvalidEOASignature`), so a wallet signs a
  relay as an intermediate link; the delegation fork suite already redeems an EOA relay on a
  13579 fork. No workaround.
- **One relay per delegate.** A delegate listed on two domains gets one relay per voice, at the
  sum of its rows' shares. The relay keeps the carried voice's domain whatever the rows' domains
  (ADR 0017 "Same split").
- **The carried cap is the chain's lowest cap**, the cap "Voices I carry" shows: a relay's cap is
  `capOf(lowest cap, share)`, rounded down to the basis point. A relay cap that rounds to zero
  skips the voice (below); a delegation cap that rounds to zero still refuses the save (ADR 0016).
- **Unchanged relay.** A live relay is kept when its parent is the voice, its delegate is still a
  delegate, its domain is the voice's and its share (cap over the carried cap) is within one basis
  point per delegate of the new share, the tolerance ADR 0016 uses. Only relays of voices still
  carried are planned: a relay whose parent was revoked or expired is already dead and is not
  revoked again.
- **Revoking relays is one transaction per relay.** The relay's delegator is B's wallet, an EOA;
  the DelegationManager has no batch `disableDelegation`, so ADR 0017's "one transaction per relay
  batch" becomes one transaction per relay.
- **Order of a save.** Refusals first (split, funding, the delegations' cycle check), then the voting account's revocation user operation, B's new delegations,
  the relay revocations, and the new relays. Every refusal comes before the first popup.
- **Loop and zero cap on a carried voice: skipped, not refused.** A relay to the voice's owner or
  to any wallet of its chain, or one whose cap rounds to zero at a share, skips that voice whole:
  no relay of it is signed, its live relays are left alone, the rest of the save goes through, and
  its row in "Voices I carry" says why ("Not passed on: it would loop back to <delegate>", "Not
  passed on: its cap rounds to zero at your shares"). A loop the owner creates with their own
  delegations stays refused (ADR 0016).
- **The count.** The editor states the signatures (one per delegation and relay, one for the
  revocation user operation) and the most transactions (the revocation's `handleOps`, one per
  revoked relay, two to publish each new delegation or relay) before signing.
- **"Pass on to my delegates"** plans the voice alone at the current shares (the live caps as
  shares): it appears when a delegate of B has no matching relay, signs the missing ones and first
  revokes that voice's outdated relays, e.g. those left by a "Revoke" on one delegate. A skipped voice shows its
  reason on the row instead of the button.
- **The reads.** "My delegates" reads B's live relays with its delegations, and takes the carried
  voices from "Voices I carry"'s query (ADR 0019), so a save plans from what the page shows.

## Alternatives considered

- **One relay per row**, each narrowed to the row's domain where it fits: closer to B's intent on
  per-quest rows, but ADR 0017 keeps the carried domain.
- **The leaf's cap** instead of the chain's lowest: a relay above the chain's lowest cap is never
  usable above it.
- **Exact cap equality for an unchanged relay**: re-reading shares rounded to two decimals would
  re-sign every relay on an unchanged save.
- **A multicall for relay revocations**: a contract the app does not have; one transaction each.
- **Pass on that only signs**: next to an outdated relay it would give a delegate more than its
  share.

## Consequences

- **Decided (user, 2026-12-06):** a received voice needs no opt-in, so anyone can publish to B a
  voice whose cap rounds to zero at B's shares (e.g. 1 wei) or whose chain holds one of B's
  delegates. Such a voice is skipped and explained on its row; it never blocks B's save.

- A save's popups grow with the voices carried; the count is shown before the first one.
- "Revoke" on one delegate does not touch B's relays; the carried voices then show "Pass on to my
  delegates", which revokes the outdated relays.
- The relays B signed are read on each profile load (`listPublishedBy`), already part of the
  "My delegates" read.
