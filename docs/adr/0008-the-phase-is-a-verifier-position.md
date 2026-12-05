# 0008 - The current phase is a verifier position, not a date the caveat reads

**Status:** Proposed (agreed in principle by the user; Jérémy to confirm on 2026-12-06, with the names)
**Date:** 2026-12-05
**Triggered by:** user decision, session of 2026-12-05, on how `QuestScope` knows the phase

## Context

`QuestScope` must refuse a delegate in phase 1 (spec ch. 5.4, 5.5): otherwise a delegate takes
the lock before the owner could vote, and no script can undo it. The quest dates already live on
the graph as admin triples `(quest, starts_on, <date>)` and `(quest, ends_on, <date>)`
(`apps/quest/app/lib/quest/ontology.ts`), whose objects are Things pinned to IPFS, as the
`intuition` skill requires for every atom except CAIP-10 addresses.

A contract cannot read those dates. `getAtom(termId)` returns the atom's bytes, here
`ipfs://bafkrei…` (read on testnet vault `0x2Ece…AB91`, atom `0x0af0…1507`, label `2026-12-13`);
the date is in the pinned JSON, off chain. The app also reads the dates as whole days in the
visitor's timezone, which a contract cannot reproduce, and three phases need two boundaries the
graph does not hold yet.

## Decision

The verifier marks the current phase of each quest with a position. Three pinned Thing atoms
name the phases (direct votes, delegates, deliberation); at each boundary the verifier redeems
its position on `(quest, <phase predicate>, <previous phase>)` and deposits on
`(quest, <phase predicate>, <next phase>)`. At each redemption `QuestScope` reads which phase
triple the verifier holds shares on and applies the rule of spec ch. 5.4. No position means the
quest accepts no vote; a position on more than one phase triple is refused as ambiguous. The
phase atom and predicate ids are fixed and set once, in the caveat's deployment, and resolved
by `term_id`. The `starts_on` and `ends_on` triples stay the calendar the app displays and the
script reads; they are unchanged.

## Alternatives considered

- **Date atoms as plain strings the caveat parses** - plain-string atoms are legacy duplicates
  per the `intuition` skill; the dates would leave the canonical IPFS convention.
- **Inline JSON Thing atoms** (`{"@context":"https://schema.org/","@type":"Thing","name":…}`,
  indexed as `Thing` on testnet) - readable on chain through `getAtom`, but the caveat would
  parse JSON and dates, every redeemer would supply them, and the timezone question remains.
- **A registry contract where the verifier writes phase timestamps** - exact timing, but a
  second contract the spec does not plan.
- **Phases enforced by the script only** - cannot undo a lock a delegate took in phase 1.

## Consequences

**Positive:**
- The same mechanism as activation and validation (ADR 0006): one authority, read live.
- No parsing, no timezone, no new contract; the date ontology stays as Jérémy built it.

**Negative:**
- A phase changes when the verifier acts, not at the second its date names: the verifier's
  triggers (spec Q2) now drive every phase boundary.
- Three verifier transactions per quest more, and a compromised verifier key can move phases;
  the security review covers it with the other verifier risks.

**Neutral (worth knowing):**
- The phase triples are readable by any Intuition tool, so the app can show the phase from the
  graph.
- Which accounts may vote in phase 3 (the jury) is not settled by this ADR.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5, 5.6
- Skill: `.agents/skills/intuition/reference/schemas.md` (pin everything but CAIP-10)
- Related ADR: 0004, 0006
