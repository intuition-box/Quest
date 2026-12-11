# Onboarding and phase indicator

Status: brainstorm. Owner: Jeremie (onboarding and the delegate-to-members default).

## Goal

Explain delegated voting where the user meets it, in a few screens, and show at all times which
phase a quest is in.

## Content to explain

- Your vote is yours: you vote directly, and you always have the last word (last day, owners
  only).
- Delegating: a voting account holds a budget, deposits in your name only, never withdraws.
- Your delegates vote for you from day 3 to the day before the end, at most their cap, once per
  quest.
- Revoke at any time.
- Results count members' votes, normalised: your split matters, not the amount.

## Decided (2026-12-06)

1. Intent: everyone delegates to members by default. The onboarding therefore shows on the first
   visit, not only on the delegations page, and leads to delegating to members (suggested
   first, as `delegateSuggestions` already orders them).
2. Format: a 3-screen stepper reusing step 1's stepper card (your vote stays yours; the voting
   account and delegates; phases and revocation), plus a "How delegation works" link to replay it.

## Decided (user, 2026-12-08)

3. Order: the onboarding explains first (liquid voting, then how Quest runs it), and its first
   step after the explanation is choosing a **set of delegates, 5 to 10 recommended**. This settles
   open point 1: members are suggested first and nothing is pre-selected.

4. Framing: delegation is not an alternative to voting. **Everyone sets delegates.** When the
   owner votes, delegates add small stakes beside the owner's and never on the opposite side
   (the vault refuses it, ADR 0013); when the owner does not vote, their stakes together are 100 %
   of the owner's vote. The explanation starts with what a quest is (one week, one quest, $250,
   Intuition.box members decide the split by voting on Intuition), then delegation.

   Open: "delegates weigh little beside the owner's own vote" holds only while the total per quest
   is small against what the owner stakes. Nothing enforces it today.

## Built so far (first cut, not merged)

- `/app/onboarding`, readable without a wallet: ten explanation screens in four chapters (Quest, The problem, Liquid voting, In Quest), under a
  timeline with one track per chapter and a dot per beat, which plays through them
  (`components/onboarding/HowItWorks.tsx`): Quest (the
  week, the reward, members decide the split); Liquid voting, after the governance explainer
  (explainer.dao.intuition.box: the two classic ways and their cost, its animated vote-flow
  scene ported as `VoteFlowScene.tsx` and adapted to Quest: a voice split between two delegates,
  delegates beside an own vote, a numbered quest that changes week to week so that a delegation for
  every quest reads apart from one for a single quest, the last day; then what most DAOs do
  against what Quest does); In Quest (everyone chooses delegates, they back your vote or stand in for it,
  both names on a delegated vote, the three phases, the limits), then the choice
  (`components/onboarding/ChooseDelegates.tsx`): members first, then accounts that voted, by
  participation (ADR 0013), each with the voices it carries and its Atlas attestations; a search for
  anyone else.
- 5 to 10 is a recommendation, not a limit: 1 is enough to continue, and more than 10 only warns
  (`lib/delegation/onboarding-choice.ts`).
- Choosing signs nothing. The set is kept in the browser (`localStorage`) and "My delegates" on the
  profile opens with it in equal parts when the wallet has no delegate; it is cleared once saved.
- Ways in: a banner on the home page for a visitor with no wallet or a wallet with no delegate
  (ADR 0034), "Get started" in the menu, "How delegation works" on the profile.

Not built: the third step (budget and signature) inside the onboarding, which today is the
profile's setup; the blocking setup on the first action and the carriers' screen (ADR 0034); the
phase indicator below.

## Open points [DRAFT - input wanted] (Jeremie)

1. Phase indicator: proposed, on the quest card and the quest page next to the UTC dates, three
   states: "Your vote", "Delegates vote (from <date>)", "Last day: owners only".
