# 0071 — The signed manager link is kept in the browser until the indexer serves it

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/manager-link-store.ts`; ADRs 0042, 0053, 0070

## Context

Readers find a wallet's delegation account through its published manager link (ADR 0053). The
indexer serves a publication seconds after it lands, or never when publishing fails. Read only
from the indexer, a setup interrupted after the wallet signed the link would ask for the
signature again, and the owner's first vote without popup would wait on the indexer.

## Decision

- The signed manager link is kept in this browser's IndexedDB, beside the delegation account key, with a
  flag saying whether its publication went through. It is stored as the v2 payload a
  publication pins (`encodeManagerPublication`), so one codec reads both.
- The app's `ManagerLinkReader` returns the published links plus the kept one when the indexer
  does not serve it yet. `activeManager` checks it as any other: signed by the wallet, live.

## Alternatives considered

- **Indexer only**: a second signature popup after a refresh at the wrong moment.
- **localStorage**: the key already lives in IndexedDB; one store for both.

## Consequences

- A setup resumes after the signature: the next step is the publication, not a new signature.
- The kept link is device-local: another device reads the published one.
