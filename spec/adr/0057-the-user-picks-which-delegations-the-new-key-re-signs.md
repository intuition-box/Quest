# 0057 — The user picks which delegations the new key re-signs

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/manager-recovery.ts`; ADRs 0051, 0054, 0055
**Amends:** 0051 (the new key re-signs what the old one signed)

## Context

After a lost or copied key, the new key re-signs the delegations and relays the old key had signed
(ADRs 0051, 0054). A copied key may have signed delegations the owner never made, for instance to
the thief. On chain they look like the owner's own; re-signing them all would bring the thief's
delegations back to life.

## Decision

- Recovery lists the delegations and relays to re-sign, each with its delegate's name, domain, cap
  per quest and the date it was published, and the user ticks the ones it recognises.
- Nothing is re-signed without a tick. Delegations published in the days just before the recovery
  start unticked, with "Created recently: check it".
- Unticked delegations stay void; the owner can revoke them for good.

## Alternatives considered

- **Re-sign everything**: revives what a thief signed.
- **Re-sign nothing**: safe, but the owner delegates again by hand and every relay below a
  delegation breaks (ADR 0054).

## Consequences

- `planResign` takes the user's selection; step 5 builds the list screen.
- Re-signing costs no popup: the new key signs.
