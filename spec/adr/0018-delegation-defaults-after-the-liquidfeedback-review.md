# 0018 — Delegation defaults after the LiquidFeedback review

**Status:** Accepted
**Date:** 2026-12-06
**Amends:** 0004 ("Expiry, optional" becomes a default expiry), 0013 ("an optional expiry": every delegation and relay now carries `TimestampEnforcer`)
**Details:** `spec/plan/quest-delegation.md` "Delegations"; `apps/quest/app/lib/delegation/delegations.ts`; PR #22 (`spec/research/`, LiquidFeedback and the Liquid Democracy Journal)

## Context

Jérémy's review of LiquidFeedback (PR #22) asked four questions of the delegation design: a
per-quest opt-out of a long-lived delegation, whether a quest delegation should replace a
general one on that quest, a default expiry with re-confirmation, and how relays race their
intermediary. ADR 0004 made the expiry optional; ADR 0013 signs `TimestampEnforcer` only when
the delegator sets one.

## Decision

1. **Two types, both revocable** with `disableDelegation`: a **general** delegation (domain =
   the collection, every quest) and a **per-quest** delegation (domain = one quest). There is no
   per-quest opt-out of a general delegation: the owner revokes it, or votes and re-splits
   themselves, since the owner keeps the last word (ADR 0004).
2. **Overlapping delegations add up.** A general delegation to Zet and a quest-5 delegation to
   Saulo both cast on quest 5, each within its own cap and once per quest. LiquidFeedback's
   "the narrower delegation overrides the broader" is rejected on purpose: each delegation is a
   separate signed budget, the enforcer checks each on its own, and an override would need a
   registry the enforcer reads.
3. **Default expiry** through the standard `TimestampEnforcer` (terms `after = 0`,
   `before = expiry`, valid while `now < before`):
   - **general**: three calendar months after signing, at the same UTC time of day, on the same
     day of the month, or that month's last day when it has fewer (Nov 30 → Feb 28, or Feb 29 in
     a leap year). Chosen over a flat 90 days because "renew on the 6th" reads better than a
     date that drifts by a day or two;
   - **per-quest**: the quest's end, the end instant of ADR 0010 read from the admin-held
     schedule (`DelegationWindow.end`); the builder refuses a quest that has already ended.
   The builders (`buildDelegation`, `buildRelay`) set it from the signing time and, for one
   quest, the quest's end; a relay follows the same rule by its own domain. An explicit
   `expiresAt` still replaces the default: it is one optional argument, and the step 5 UI
   decides whether to offer it. The self-delegation stays untimed (ADR 0003).
   **Re-confirmation** is signing a new delegation, with a new salt; the old one simply expires
   or is revoked. The prompt two weeks before a general delegation expires is step 5 UI.
4. **Relays: no contract change.** A sub-delegate who casts on a quest before its intermediary
   uses the delegation for that quest (ADR 0004, once per quest), and the intermediary can no
   longer cast it there. Accepted: the delegation window opens three days into the quest
   (ADR 0002), which leaves the intermediary time to vote first, so the race is rare.

## Alternatives considered

- **Per-quest opt-out flag on chain**: a new enforcer state and a new write per quest, for what
  revocation and the owner's own vote already give.
- **Narrower overrides broader**: the enforcer would have to know every delegation an owner
  signed; and an owner who wants both delegates to vote would have no way to say so.
- **No default expiry**: voices delegated once would stay with an inactive delegate for good.
- **90 days flat**: simpler arithmetic, a date that does not match the signing day.
- **Relay waits for the intermediary**: needs ordering state in the enforcer.

## Consequences

- Every delegation and relay is `[QuestVoteEnforcer, TimestampEnforcer]`; chain verification
  already accepts that shape.
- A general delegation must be re-signed every three months; the app warns two weeks before.
- An owner with two overlapping delegations may see two delegated votes on one quest, up to the
  sum of the caps, and can withdraw either at any time.
