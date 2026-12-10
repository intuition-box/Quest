# 0083 — A browser can remove its own key

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/lib/delegation/manager-recovery.ts` (`removeOwnKey`); `spec/plan/profile-dashboard.md` ("Cards")

## Context

ADR 0081 lets a browser that keeps its key declare another device's key lost, and never removes
this browser's own key. A user who wants to stop using a browser (a shared or old computer, a key
they no longer trust) had no way to take that browser's key off their delegation account from that
browser: only from another device, or by revoking everything.

## Decision

- The Browser account card offers "Remove this browser's key", asked once before it runs.
- The wallet signs the delegation account's user operation calling `removeSigner(this key)`; this
  browser's key submits it and pays its gas, as in ADR 0081.
- Then the key sends what is left of its gas back to the wallet, in the same action, with no
  wallet signature. The removal runs first because the key pays for it; the transfer keeps a
  margin of two transfers' worth of gas at the current fee.
- Once the gas is back (or nothing was left), this browser forgets the key: the browser shows the
  recovery, as any browser with no key does.
- What the key signed stops counting (the `MultiSigDeleGator` checks signatures against its current
  signers). Another device's key re-signs the ticked ones from there (ADR 0081's list).
- The wallet is never removed. The removal is refused when this browser's key is short of gas.

## Alternatives considered

- **Only from another device** ("Declare lost"): leaves a user with one browser no way out but
  "Revoke everything".
- **Send the gas back first**: the key could no longer pay for its removal.
- **Keep the removed key stored**: a private key kept for nothing; the gas it held is already back.

## Consequences

- A user can retire a browser from that browser. If the transfer back fails, the key is kept so its
  gas is not stranded, and the error says so.
