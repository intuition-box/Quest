# 0074 — A lost key shows the recovery; a blocked schedule stays open

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/components/profile/VotingAccountSetup.tsx`,
`apps/quest/app/routes/app+/schedule.tsx`; ADRs 0057, 0070, 0075

## Context

Two user flows of step 5 (spec/plan/delegation-account.md) were built with a default and brought
to the user:

1. This browser no longer holds the key of a delegation account that is set up (storage
   cleared, another browser). The setup sequence could offer to create a new key, or the card
   could send the user to the recovery (ADR 0057).
2. An admin schedules a quest while another admin still holds a later schedule on chain
   (ADR 0075). After the transaction, the schedule screen could close as usual, or stay open
   with the admins named.

## Decision

1. When this browser has lost its key, the voting account card shows the recovery instead of the
   setup sequence.
2. After scheduling, the schedule screen stays open while another admin still holds a later
   schedule, names them, and offers an "Open the quest" link.

## Why

1. The recovery removes the keys the user picks and re-signs the ticked delegations (ADR 0057).
   A fresh key added by the setup would leave the lost key a signer and every delegation it
   signed in force.
2. The schedule the admin just set does not apply until the named admins redeem theirs. Closing
   the screen would hide that, and the link still leads to the quest.

## Alternatives considered

- **The setup creates a new key**: a popup-free path back, but the lost key keeps its power.
- **Close the schedule screen after the transaction**: the usual flow, and the blockers go
  unseen.

## Consequences

- The setup sequence does not offer a new key to a delegation account whose key this browser lost; the
  recovery does.
- The schedule screen closes on its own only when no later schedule remains.
