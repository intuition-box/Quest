# Onboarding and phase indicator

Status: brainstorm. Owner: Jérémy (onboarding and the delegate-to-members default).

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

## Open points [DRAFT - input wanted] (Jérémy)

1. How "delegate to members by default" is offered: members pre-selected with equal sliders, a
   one-click "Delegate to the members" choice, or members only suggested.
2. Format: proposed, a 3-screen stepper reusing step 1's stepper card (your vote stays yours;
   the voting account and delegates; phases and revocation), plus a "How delegation works" link
   to replay it.
3. Phase indicator: proposed, on the quest card and the quest page next to the UTC dates, three
   states: "Your vote", "Delegates vote (from <date>)", "Last day: owners only".
