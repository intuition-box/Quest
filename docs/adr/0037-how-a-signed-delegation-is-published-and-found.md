# 0037 - How a signed delegation is published on the graph and found again

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3; ADR 0032 leaves the payload, the lookup and the trust rules open.
Ported from branch `feat/voice-delegation` to the MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, which was never merged; this version keeps
its number. The publication format does not depend on the caveat set, so the decision is
unchanged; only the signer rule is restated for the MVP caveat table (ADR 0046): a relay no
longer carries `QuestScope`, so its signer is always read from its delegator.

ADR 0032 publishes every signed voice delegation and relay as a pinned Thing linked to the
delegate's account atom by `(delegation, <delegates to>, delegate account)`. It does not say what
the Thing holds, how a delegate rebuilds a relayed voice's chain, which publications count, nor
what the app does while Jérémy has not named the predicate (spec Q6). The app pins through its
own route (`/resources/pin-thing`: `name` up to 500 characters, `description` up to 5000), and the
indexer resolves a pinned Thing's fields into `atom.value.thing`.

## Decision

- **Payload.** The Thing's `name` is `Quest voice delegation <hash>` (or `Quest voice relay
  <hash>`); its `description` is a JSON document `{ type: "quest-voice-delegation", version: 1,
  chainId, fallback, delegation }`, the delegation with its caveats' `enforcer` and `terms`,
  `salt`, `signature`, and neither `args` (the redeemer's) nor the hash (recomputed, never read).
  The app reads it back from the indexer's `value.thing.description`; a publication the indexer
  has not resolved, or that does not parse, is `unreadable`.
- **One delegation per publication.** A relay's parents are not copied into it. The app rebuilds
  the chain by walking up: the parent of a relay signed by B is the publication to B's account
  whose hash is the relay's `authority`, up to 8 links. A missing parent is `parent-missing`.
- **Who publishes counts.** A publication counts only if its triple's creator is the wallet that
  signed it: the owner's wallet for a voice delegation (the wallet in its `QuestScope` terms), the
  carrier's wallet for a relay (its delegator). The delegation in the payload must name the
  account the triple points at. Every usable publication then passes `verifyVoiceChain`
  (ADR 0036) with its delegate as redeemer. Nothing about a quest (schedule, cast flag) is
  published: it is read from `QuestScope` (ADR 0050).
- **The predicate.** Its label is one constant, `delegates to`, until Jérémy names it (Q6). Its
  `term_id` is resolved at runtime as the app resolves its other predicates: the canonical atom
  with that exact label, a structured atom preferred over a plain-string one. No such atom means
  the typed value `predicate-missing`; the app neither invents an id nor creates the atom.
- **The delegate's account atom** is the atom whose data is the checksummed wallet address, as
  the Members page creates it; its `term_id` is `calculateAtomId` read on chain.
- **The writes.** Publishing is at most two transactions from the signer's wallet: `createAtoms`
  for the delegation atom and, if missing, the delegate's account atom; then `createTriples`.
  Costs are read on chain and each creation is previewed (intuition skill); a term that already
  exists is skipped. A failed pin is the typed value `pin-failed`, never a plain-string atom.

## Alternatives considered

- **The whole chain in a relay's payload** - one read, no walk, but 5000 characters hold about
  four delegations, and the copies would go stale on their own.
- **Any publisher** - simpler, but anyone could republish an owner's old fallback later and make
  it look like the latest one (ADR 0038).
- **Fetching the payload from an IPFS gateway** - one more network dependency; the indexer
  already resolves pinned Things for the rest of the app.
- **Creating the predicate atom on first use** - it would fix a name Jérémy has not chosen.

## Consequences

**Positive:**
- A delegate finds every voice it can carry with a handful of GraphQL reads, each verified.
- A publication someone else made of an owner's delegation is ignored.

**Negative:**
- Until the `delegates to` atom exists on a chain, nothing can be published or found there.
- A fresh publication is unreadable until the indexer resolves its IPFS content.
- Anyone may create another atom labelled `delegates to`; if it became the canonical one,
  publications made before and after would sit under two predicates. Q6 closes this by pinning
  Jérémy's predicate.

## References

- Spec: `spec-liquid-voting.md` ch. 5.3, 7 (Q6)
- Code: `apps/quest/app/lib/delegation/publication.ts`, `published-delegations.ts`
- Skill: `.agents/skills/intuition/` (schemas, create-atoms, create-triples)
- Related ADR: 0030, 0032, 0034, 0036, 0038, 0046, 0050
