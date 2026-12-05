# 0038 - The fallback delegate is the owner's latest valid fallback publication

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** step 3; spec ch. 5.1 step 5, CONTEXT.md (fallback delegate). Ported from
branch `feat/voice-delegation` to the MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, which was never merged, when the fallback
was mandatory and never removed. This version keeps its number and follows ADR 0047: naming a
fallback is optional and can be skipped, changed or revoked; the fifth onboarding step no longer
gates voting.

Spec ch. 5.1 step 5 and the glossary: a user may name a fallback delegate, from their first
login, to carry their voice on any quest where they do not vote themselves. A fallback is a
voice delegation like any other
(ADR 0030): nothing on chain tells one from another, and signing a new one leaves the previous
one redeemable until the owner disables it. The spec does not say whether an owner may also
hold voice delegations that are not their fallback.

## Decision

- A fallback is a voice delegation published with `fallback: true` in its payload (ADR 0037).
  A relay is never a fallback; a relayed voice inherits the flag of its root.
- An owner's **current fallback** is, among the fallback publications their own wallet made,
  the latest by indexing time whose delegation verifies (ADR 0036: signature, caveats, root,
  not disabled). A newer one that does not verify leaves the previous one current.
- Every other fallback of that owner is **superseded**: the app does not offer it to its
  delegate, and a relay rooted in it is superseded too.
- The owner has a fallback when they have a current one; `none` is a normal state (ADR 0047),
  not an unfinished onboarding. Revoking the only fallback goes back to `none`.
- A voice delegation published with `fallback: false` is an ordinary delegation: never
  superseded by a fallback, usable as long as it verifies. No flow creates one yet.

## Alternatives considered

- **The latest fallback, verified or not** - a bad publication would erase the owner's fallback.
- **The fallback kept in local storage** - the delegate's browser could not know it was replaced.
- **A separate predicate for the fallback** - a second ontology question for Jérémy, for a flag.

## Consequences

**Positive:**
- Replacing the fallback is publishing a new one; the old delegate's app drops the voice.
- The data leaves room for extra delegates if the spec adds them.

**Negative:**
- A superseded fallback stays redeemable on chain until the owner disables it: an old delegate
  that bypasses the app could still cast the voice once in a delegation window, and the cast flag
  would then refuse the new delegate on that quest (ADR 0042). Replacing a fallback should
  disable the previous one, which is revocation's work (ADR 0040).
- Two fallbacks indexed in the same second are ordered by triple id, arbitrarily.

## References

- Spec: `spec-liquid-voting.md` ch. 5.1, 5.3
- Glossary: `CONTEXT.md` (fallback delegate)
- Code: `apps/quest/app/lib/delegation/published-delegations.ts`
- Related ADR: 0030, 0031, 0036, 0037, 0040, 0042, 0047
