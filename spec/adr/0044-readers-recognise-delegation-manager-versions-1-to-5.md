# 0044 — Readers recognize delegation manager versions 1 to 5

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/quest/resolution.ts` (`MANAGER_VERSIONS`); ADR 0036 (versioned DMs)

## Context

A redemption names its redeemer, a delegation manager. The resolution script and the active-DM
lookup map a DM back to its wallet by deriving the DMs of candidate wallets, version by version
(ADR 0036). A wallet moves to a new version only after its browser key took its DM over, so
versions beyond the first few are not expected. The derivation needs a bound.

## Decision

- Readers derive versions 1 to 5 of each candidate wallet (`MANAGER_VERSIONS = 5`), one constant
  shared by the resolution script and the active-DM lookup.
- A cast by a DM outside that range is not dropped: the resolution credits it to the DM address.

## Alternatives considered

- **Read the version from the published manager link**: exact for any version, but depends on the
  publication reader; it can replace the bound once that reader carries manager links.
- **A larger bound**: more derivations per member for a case that needs four takeovers of one
  wallet.

## Consequences

- A sixth takeover of the same wallet would show its casts under the DM address until the bound
  moves.
