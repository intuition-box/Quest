# 0053 — The manager link is published as the object of `has delegation manager`

**Status:** Accepted (user, 2026-12-08), to be confirmed by Jeremie (ontology)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-account.md` ("Ontology"); ADRs 0036, 0050
**Amends:** 0050 (the triple of a manager link)

## Context

Delegators find a wallet's active DA through its live manager link, signed by the wallet
(ADR 0036), so the signed link must be published. With the predicate of delegations it reads
`(manager link, delegates to, owner's wallet)`: the owner delegating to itself. The plan already
creates a `has delegation manager` predicate for `(wallet, has delegation manager, DA)`.

## Decision

The manager link is published as `(wallet, has delegation manager, L)`, where `L` is an atom
whose data is the v2 payload of the signed manager link (kind `manager-link`, ADR 0050). The
triple reads "the wallet has this delegation account", and the atom carries the proof. No other
predicate is created for it, and the separate `(wallet, has delegation manager, DA)` triple is
not written.

## Alternatives considered

- **`delegates to`**: reads as a self-delegation.
- **A dedicated `manager link of` predicate**: readable, but one more predicate atom to create
  and maintain.

## Consequences

- Readers look up a wallet's manager links among the objects of its `has delegation manager`
  triples, then check each as ADR 0036 says (signed by the wallet, live, naming one of its DAs).
- Publishing a manager link needs the predicate's term id in the chain's manifest; until it is
  created on a chain, manager links are not published there.
- Jeremie confirms the predicate's label and shape before it is created on 1155.
