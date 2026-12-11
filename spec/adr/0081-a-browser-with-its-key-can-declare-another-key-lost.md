# 0081 — A browser that holds its key can declare another device's key lost

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/lib/delegation/manager-recovery.ts`, `apps/quest/app/lib/hooks/useManagerSecurity.ts`;
`spec/plan/profile-dashboard.md`

## Context

A key is removed from the delegation account only during a recovery (ADRs 0051, 0055, 0057): from a
browser that has no key, which adds its own and may remove others. A browser that still holds its
key cannot remove another device's key. The case the meeting of 2026-12-09 named, a browser key
compromised while the user still has a working device, had no answer short of "revoke everything".

## Decision

- Every key of another device gets "Declare lost" in the browser account card. The wallet signs one
  operation of the delegation account that removes the picked keys (`removeSigner`, batched when
  several); this browser's key submits it and pays its gas. One wallet popup.
- The wallet and this browser's key are never removed by it.
- Every delegation and relay the removed key signed becomes void, since the delegation account checks
  signatures against its current signers. The re-signing list of ADR 0057 follows: this browser's
  key re-signs the ticked ones, recent ones unticked, and the publisher shares them.

## Alternatives considered

- **Revoke everything**: stops every delegation and voice, including the ones the stolen key never
  touched, and asks for a new setup.
- **Recover from a new device only**: leaves the user exposed until they find a device without a key.

## Consequences

- A new service function next to `recoverKey`, with tests; the hook gains `declareLost`.
- Removing a key that is not a signer is refused before the wallet signs, as in the recovery.
