# 0050 — The v2 publication names the signing wallet and the named wallet

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/publication.ts`; ADRs 0027, 0041, 0047
**Amends:** 0041 (the payload's fields)

## Context

ADR 0041 moves the published payload to version 2 and names the delegate's wallet as the triple's
object. With delegation accounts, a relay's delegator is the carrier's DA, so the signed delegation
no longer names the carrier's wallet, and the delegate is a DA, not the wallet the triple names.
Readers key cycles, edges and relay parents by wallet.

## Decision

The v2 payload is `{ chainId, kind, from, to, delegation }`:

- `kind`: `delegation`, `relay` or `manager-link`; a kind its authority contradicts is unreadable.
- `from`: the wallet that signs (the owner for a delegation or a manager link, the carrier for a
  relay).
- `to`: the wallet the triple names.
- Readers accept a publication only when the delegator is a DA of `from` and accepts the signature
  (ERC-1271 read on chain), and the delegate is a DA of `to` (versions 1 to 5, ADR 0044); for a
  delegation, `from` is the owner the terms name. A v1 payload is unreadable (ADR 0047).

## Alternatives considered

- **Derive the wallets from the DAs at read time**: a DA maps to a wallet only by trying candidate
  wallets, which a reader of the graph does not have.

## Consequences

- Each published row costs one `isValidSignature` read when the graph is drawn, up to the graph
  limit of 1000 rows.
- The triple for a manager link reads `(manager link, delegates to, owner's wallet)`; a dedicated
  predicate is an open ontology question for Jeremie.
