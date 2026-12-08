# 0060 — A suspected copied key is handled by "revoke everything"

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** ADRs 0051, 0055, 0057; `spec/plan/delegation-manager-scenarios.md` (D6)

## Context

Recovery (ADRs 0051, 0055, 0057) starts when this browser has no key or its key is no longer a
signer. A key copied by someone else while it is still in the owner's browser reads as healthy, so
recovery does not offer itself.

## Decision

The app adds no "my key may have been copied" entry. An owner who suspects a copy uses "revoke
everything" (the manager link disabled, ADR 0039) and sets up again.

## Alternatives considered

- **A dedicated entry into recovery**: replaces the key and keeps the voices delegated to the
  owner, at the cost of one more screen.

## Consequences

- After "revoke everything", the voices delegated to the owner stop (ADR 0039) and its delegators
  follow it when it links again (ADR 0038).
