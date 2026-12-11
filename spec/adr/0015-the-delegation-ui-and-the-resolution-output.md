# 0015 — The delegation UI and the resolution output

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/voting-account.md`, `spec/plan/profile.md`, `spec/plan/delegate-phase.md`, `spec/plan/resolution.md`

## Context

The delegation services are built (ADRs 0012-0014); the app has no screen for them yet. The
user wants the delegation logic and the framework implemented, with as much as possible reused
from the existing app: Jeremie's vote page and forms, step 1's voting account stepper (in git
history since ADR 0012 removed it from the vote page), the activity feed. The onboarding and the
"delegate to members by default" offer are Jeremie's to design (`spec/brainstorm/onboarding.md`);
the MetaMask auto-refill is later (`spec/brainstorm/auto-refill.md`).

## Decision

### One profile page

Everything a wallet manages sits on one profile page, separate from the personal vote, in this
order:

1. **Voting account**: step 1's stepper card reused with three steps (deploy, `approve(va, 1)`,
   fund), its "sign" step dropped and its approval text changed to deposits only. Funding is
   mandatory before the first delegation; the amount is free (no packs, no estimate from a rhythm
   of quests, since what delegates vote on will grow beyond quests). The card shows the balance,
   the casts it covers (balance ÷ total per quest), top-up and withdraw, and a low-balance alert
   under 3 casts, also as a header badge.
2. **My delegates**: a total per quest, then one slider per delegate (shares sum to 100 %, cap =
   total × share); each delegate shows its personal votes on the last 5 quests and how often its
   choice ended in the top 3. "Edit" revokes and re-signs in one action (a signed delegation
   cannot change). Relays show as a line under the delegate.
3. **Voices I carry**: read-only; receiving needs no signature or opt-in.
4. **History**: the existing activity feed filtered on the wallet (an `account` filter beside
   `questId`). Delegated deposits land on the wallet, so the feed holds the wallet's own votes and
   those cast for it, marked "cast by <delegate>" from `RedeemedDelegation`.

Delegations to different delegates are independent; only a relay chain shares its root's use.

### The delegate's vote (phase 2)

A delegate without a personal vote on the quest votes for itself first on the existing vote
page; its carried voices reuse that split. "Cast for my delegators" is one button for every
usable voice. Skipped voices show their reason (budget empty, holds the other side, already used,
shared delegation, no split). Revoked, expired and out-of-domain delegations are not shown at
all. Owners are not notified in v0.1: the cast shows in their history.

### Resolution output

The script snapshots positions at the first block at or after the quest's end timestamp, writes
one JSON file per quest, and marks the part of each member's position a delegate cast (from the
canonical DelegationManager's events, ADR 0008). The app's results page is unchanged.

## Alternatives considered

- **A separate "My account" page beside the delegations page**: rejected for one profile page.
- **Funding packs (1 month, 1 year) or a rhythm-based suggested budget**: rejected; the amount
  is free.
- **Notifying owners of each cast**: deferred; the history shows it.
- **Showing revoked or expired delegations to the delegate**: rejected; they simply disappear.

## Consequences

- New UI is limited to the profile page's delegates, voices and history sections, and the
  carried-voices list with its button; the rest is reused.
- `ActivityFeed` gains an `account` filter, an additive change to Jeremie's component.
- The resolution script needs an archive RPC for quests that ended long ago.
