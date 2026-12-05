# 0032 - Signed voice delegations are published on Intuition

**Status:** Accepted (predicate name pending Jérémy, spec Q6)
**Date:** 2026-12-05
**Triggered by:** design gap found before step 3; user decision

## Context

A voice delegation is signed in the owner's browser and redeemed from the delegate's wallet in
another browser (ADR 0030). Mission 10 ran every account in one browser and never had to move a
signed delegation between people. The spec said only "local storage or JSON". A signed
delegation is not a secret: only the named delegate can redeem it, within its caveats.

## Decision

When a voice delegation or a relay is signed, the app pins it to IPFS through the app's existing
pin route, following the intuition skill (a pinned Thing; the signed delegation travels in it),
and publishes it on the graph: the delegation atom, linked to the delegate's account atom by a
triple `(delegation, <delegates to>, delegate account)`. A delegate finds the voices it can
carry by GraphQL on that predicate, then reads and verifies each delegation (signature, chain,
`disabledDelegations(hash)` on the `DelegationManager`) before using it. The owner pays the atom
and triple creation, read on chain. Self-delegations stay local: only their own wallet uses them.

## Alternatives considered

- **An API on the app's server** - free for users, but a database on the Coolify deployment,
  infrastructure the spec does not plan.
- **A link the owner sends by hand** - no infrastructure, but a fallback delegate would carry
  nothing unless the owner remembers to send it.

## Consequences

**Positive:**
- Delegates discover their voices with no action from the owner beyond signing; anyone can read
  who carries whose voice (G7).

**Negative:**
- Each delegation costs an atom and a triple; the ontology gains a predicate (Jérémy to name it).
- The app must never trust a published delegation without verifying it.

## References

- Spec: `spec-liquid-voting.md` ch. 5.3, 7
- Skill: `.agents/skills/intuition/` (pin, atoms, triples)
- Related ADR: 0030, 0031
