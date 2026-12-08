# 0047 — The app reads only chains through the delegation manager

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-manager.md` ("Chains"); ADRs 0033, 0039

## Context

Before the delegation manager, delegations went from the voting account to the delegate's wallet
with 96-byte terms. The app's readers, planners and verifier could keep a path for them beside the
new chains `[relay…, delegation, managerLink]`. The user confirmed on 2026-12-08 that the old
format never reached production: only testnet delegations use it.

## Decision

- The app builds, verifies, plans and reads only chains rooted in a manager link, with 160-byte
  terms on delegations and relays. No legacy 96-byte path is kept.
- Old-format testnet delegations are ignored; their owners delegate again.

## Alternatives considered

- **A legacy read path**: code and tests for delegations no production user holds.

## Consequences

- `chain-verification.ts` refuses 96-byte terms (`caveats`); `vote.ts` requires the manager link
  at the root; the publication reader treats a version-1 payload as unreadable rather than legacy
  (amends ADR 0041 on that point).
- Test fixtures move to the new chain shape.
