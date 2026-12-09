# 0089 — Adding a browser is named the same everywhere

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/components/profile/ManagerSecurity.tsx`

## Context

ADR 0088 renamed the form for a browser without a working key to "Add this browser" and kept three
texts that still spoke of a recovery: the success line, the confirmation of "Remove this browser's
key", and the warning when a removed key's gas stayed on it. Nothing on screen is called a recovery
any more, so these texts pointed to an action the user cannot find.

## Decision

- The success line reads "Added: this browser's key signs for your delegation manager. Vote and
  delegate from here."
- The confirmation of "Remove this browser's key" ends with "This browser then needs to be added
  again to vote and delegate." (no mention of the wallet).
- The warning after a removal whose gas stayed ends with "Adding this browser again sends that gas
  back first."
- The errors a vote or a delegation raise when this browser has no key say "This browser can't sign
  for you yet: add it on your Browser account card" (the voting account card no longer holds it).
- Refines ADR 0088's note that these texts stay unchanged; the rest of 0088 stands.

## Alternatives considered

- **Keep "recovery" in these three texts** (ADR 0088): two names for one action.

## Consequences

- The flow is named one way from the alert to the success line. Internal names (`Recovery`,
  `recover`, `needsRecovery`) are unchanged.
