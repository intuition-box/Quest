# 0085 — A recovery sends a removed key's gas back first

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/lib/delegation/manager-recovery.ts` (`returnKeyGas`); `apps/quest/app/lib/hooks/useManagerSecurity.ts` (`recover`)

## Context

ADR 0083 keeps this browser's key stored when its removal landed but its gas could not go back to
the wallet, so that gas is not stranded. That browser then shows the recovery, and the recovery
saves its new key in the same storage entry: the kept key, and the gas it holds, would be lost. The
removal cannot be retried either, since the key is no longer a signer.

## Decision

- When a recovery starts from a removed key that this browser still holds (`key-not-signer`), that
  key first sends what it holds back to the wallet, then the new key is prepared and funded.
- The key signs the transfer itself, no wallet popup; it keeps two transfers' worth of gas at the
  current fee, as in ADR 0083. Nothing is sent when too little is left.
- If that transfer fails, the recovery stops before anything else changes, and says so; the user
  tries again.
- One function, `returnKeyGas`, sends a key's gas back for both the removal (ADR 0083) and the
  recovery.

## Alternatives considered

- **A "Send its gas back" button** on the Browser account card for that state: one more screen for
  a rare case.
- **Forget the key anyway**: loses the gas.

## Consequences

- No browser key's gas is lost to a recovery that replaces it. The recovery's first step may be a
  transfer the user does not see; its gas comes from the old key.
