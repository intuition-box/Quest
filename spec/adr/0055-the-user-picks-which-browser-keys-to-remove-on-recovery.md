# 0055 — The user picks which browser keys to remove on recovery

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/manager-recovery.ts`; ADRs 0051, 0054
**Amends:** 0051 (which key is replaced)

## Context

A DA can hold several browser keys, one per device. A browser that has lost its key cannot tell
which of the DA's other keys is lost, copied or still in use on another device.

## Decision

- Recovery lists the DA's keys (`getSigners` less the wallet), with the one this browser holds
  marked "this device", and the user picks the keys to remove.
- The new key is added and the picked keys are removed in the same user operation the wallet
  signs, so removing keys adds no popup.
- With no key picked, the new key is added and the others stay.

## Alternatives considered

- **Add the new key and remove nothing**: a copied key would stay a signer.

## Consequences

- Delegations signed by a removed key are re-signed by the new key with the same hash (ADR 0054).
- Step 5 shows the list; a key's date is the block of the `addSigner` that added it, when readable.
