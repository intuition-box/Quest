# 0036 - The app verifies a voice's chain before redeeming it, and finds cycles before signing

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3; ADR 0032 ("the app must never trust a published delegation without
verifying it"); spec ch. 5.3 (cycle warning). Ported from branch `feat/voice-delegation` to the
MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, where every link had to carry
`QuestScope(owner, collection, verifier, budget)`. That branch was never merged; this version
keeps its number and checks the ADR 0046 caveat table instead (ADR 0034).

A delegate finds the delegations it can carry on the graph (ADR 0032), signed in someone else's
browser. The DelegationManager checks signatures, links, authority and revocation at redemption;
a bad chain then reverts the whole vote, every voice with it. Two properties are the app's alone:
the root is the owner's voting account, and every link carries the exact caveat set the app
signs. Spec ch. 5.3: cycles are not blocked on chain and the app warns before signing one.

## Decision

- `verifyVoiceChain` returns a typed verdict (`ok` with the owner and the link hashes, or a
  named fault), checked in this order, the first fault winning:
  1. shape, from the delegations alone: non-empty; no `ANY_DELEGATE`; the leaf's delegate is
     the redeemer; each link's `authority` is its parent's hash and its delegator its parent's
     delegate; the root stands on `ROOT_AUTHORITY`;
  2. caveats: the owner is the wallet in the root's `QuestScope` terms (its last caveat); the
     root carries exactly `AllowedTargets(vault)`, `AllowedMethods(deposit, depositBatch)`,
     `ValueLte(1 TRUST)`, `QuestScope(owner, collection)`; every relay exactly the same set
     without `QuestScope`. A lone link delegated to its owner is the self-delegation and carries
     the four vote methods, no cap, then `QuestScope`. Any other set is refused, a tighter one
     included: the set must be the one the app signs;
  3. the root delegator is the voting account derived from the owner (ADR 0011);
  4. every signature as the manager checks it: ECDSA when the delegator has no code, ERC-1271
     `isValidSignature` over the typed-data hash otherwise; a revert counts as a refusal;
  5. no link disabled (`DelegationManager.disabledDelegations(hash)`).
  Chain reads are injected (`getCode`, `readContract`); a failed read rejects, since it is not
  a verdict.
- The verdict does not read the cast flag or the schedule: those depend on the quest, the chain
  does not. Whether a verified voice is still castable on a quest is ADR 0050's read.
- `findCycle(edges, proposed)` takes the published delegations as edges from the wallet that
  hands a voice on (owner of a voice delegation, carrier of a relay) to the delegate's wallet,
  and returns the shortest cycle `proposed` would close, as a path from the delegator back to
  itself; a delegation to oneself is a cycle. It warns only; refusing is the flow's decision.

## Alternatives considered

- **Simulate the redemption (`eth_call`) instead** - catches everything the manager and
  `QuestScope` check, but only inside an open delegation window and for a given split, and not
  the app-only properties (root, exact caveats); the vote's preflight still does it (ADR 0013).
- **Edges keyed by voting account** - delegates are wallets (ADR 0030) and the owner signs
  through its voting account; wallets name both ends the same way.

## Consequences

**Positive:**
- One bad published delegation is dropped before it can revert a whole vote.
- The fault names the cause, for the UI's error copy.

**Negative:**
- Up to one `getCode`, one ERC-1271 call and one `disabledDelegations` read per link.

## References

- Spec: `spec-liquid-voting.md` ch. 5.3
- Code: `apps/quest/app/lib/delegation/chain-verification.ts`, `cycles.ts`
- Related ADR: 0011, 0013, 0030, 0032, 0034, 0046, 0050
