# 0094 — Adding a browser re-signs only what a removed key signed

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `apps/web/src/delegation/use-manager-security.ts` (`resignCandidates`),
`apps/web/src/delegation/manager-security.tsx` (`Recovery`),
`packages/core/src/delegation/manager-recovery.ts` (`signerOf`)
**Refines:** 0057 (the user picks which delegations the new key re-signs), 0088

## Context

A delegation carries the signature of one browser key, and the delegation account accepts it as
long as that key is one of its signers. Adding a key removes none, so it voids nothing.

"Add this browser" still listed every delegation the delegation account had signed under "Delegations to
re-sign", the older ones ticked. The list dates from the recovery of a lost key (ADRs 0051, 0057),
where the old key is removed. The user met it on a preview deployment: a new web address has its
own storage, so the browser held no key, the key of the main address still signed, and the form
asked to re-sign delegations that were all valid. Nothing was re-signed in the end, because the
re-sign step skips what the delegation account still accepts, but the screen said otherwise.

## Decision

- The form lists a delegation only when it needs a new signature: the delegation account already refuses its
  signature, or the key that signed it is ticked under "Also remove a key".
- `resignCandidates` gives each candidate `void` (refused now) and `signer` (the key recovered from
  its signature). From a browser with a working key it returns only the void ones, as before.
- Ticking a key lists what it signed; unticking it takes them off the list, and a delegation off
  the list is not sent to re-sign.
- Expired and disabled delegations are never listed: they could not be re-signed anyway.

## Alternatives considered

- **Keep the full list and explain it**: it asks for a decision on delegations nothing threatens.
- **Never list on "Add this browser"**: a key removed in the same form does void what it signed,
  and those delegations would stop without a word.

## Consequences

- Adding a browser with the other keys kept shows no re-sign list and re-signs nothing.
- A signature the app cannot attribute to one key (not 65 bytes) is listed only once it is void.
