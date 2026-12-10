# 0086 — The choosing advice shows only where one chooses

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/components/onboarding/DelegateCard.tsx`; refines ADR 0084

## Context

ADR 0084 made the onboarding's `DelegateCard` the card of every person in "Voices I carry" and on
the Members page. Opened, a card whose delegate carries more than a quarter of the members' voices
says: "Already carries the voices of N of the M members. Choosing someone else too keeps more people
deciding." The second sentence advises a choice; on the profile and the Members page nothing is
chosen.

## Decision

- The advice "Choosing someone else too keeps more people deciding." shows only on a card that can
  be chosen (`onToggle` given: the onboarding).
- The fact, "Already carries the voices of N of the M members.", and the amber footer stay on every
  card.

## Alternatives considered

- **Keep the sentence everywhere**: it asks the reader of the Members page or of "Voices I carry"
  for a choice they cannot make there.
- **Drop the whole note outside the onboarding**: hides a fact about the person that holds wherever
  they are shown.

## Consequences

- ADR 0084 stands; this refines what its cards say outside the onboarding.
- The onboarding's card is unchanged.
