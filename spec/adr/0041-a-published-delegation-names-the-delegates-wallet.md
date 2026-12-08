# 0041 — A published delegation names the delegate's wallet

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-manager.md` ("Reading and attribution", "Ontology"); ADR 0027 (the publisher)

## Context

With the delegation manager (ADR 0032) a delegation's on-chain delegate is the delegate's DM,
not its wallet. The publisher writes each signed delegation on Intuition as a triple
`(delegation, delegates to, X)` (ADR 0027). X can be the delegate's wallet or its DM.

## Decision

- **X is the delegate's wallet** (its account atom), for delegations, relays and manager links.
- A reader checks that the signed delegation's delegate is one of the DMs of that wallet
  (versions 1..n, ADR 0036). A delegate who has not set up yet is named by its wallet all the
  same; its DM v1 is derived from it.
- The published payload moves to version 2. A version-1 payload with 96-byte terms reads as
  legacy.

## Alternatives considered

- **The DM**: matches the signed delegation byte for byte, but the picker, the cycle check, the
  graph and the carried voices, all keyed by wallet, would each have to map DMs back to wallets,
  and a DM changes with its version while the wallet does not.

## Consequences

- The picker, cycles, the delegation graph and the carried voices stay keyed by wallet.
- `publication.ts` and `published-delegations.ts` check `delegate ∈ DMs(wallet)`.
