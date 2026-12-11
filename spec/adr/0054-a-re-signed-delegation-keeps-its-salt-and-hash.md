# 0054 — A re-signed delegation keeps its salt and hash

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/manager-recovery.ts`
**Corrects:** 0051 ("same terms, fresh salt")

## Context

ADR 0051 has the new browser key re-sign the delegations and relays the lost key had signed, with
a fresh salt. A fresh salt changes each delegation's hash. Relays that other delegation accounts
built below one of them name that hash as their `authority`, so they would stop and their carriers
would have to relay again, which contradicts the user's intent that delegators and carriers do
nothing after a lost key.

## Decision

The new key signs the same delegation: same delegate, caveats, authority and salt, a new signature
only. Its hash does not change, so every relay below it stays valid. The old signature is void
because its key is no longer a signer of the DA; the hash is not disabled, so the new signature is
accepted.

## Alternatives considered

- **A fresh salt (ADR 0051)**: breaks every relay below the re-signed delegation.

## Consequences

- The publisher shares the re-signed delegation under the same hash; readers keep the publication
  whose signature the DA accepts.
- `disableDelegation` stays forbidden on these hashes during a recovery: it would blacklist the
  re-signed delegation too.
