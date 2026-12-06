# Manage my delegations

Status: brainstorm. Decisions in ADRs 0004, 0012. Owner of the UI: Maxime.

## Goal

A dedicated page, separate from the personal vote, where a wallet chooses its delegates, sets
what each may spend per quest, and revokes. Mock-up: Jérémy's "Choose your delegates" (a slider
per delegate, percentage and TRUST per quest).

## What exists

| Piece | Where |
| --- | --- |
| Suggestions: approved members first, then participation matched by term id | `participation.ts` `delegateSuggestions`, `participationSuggestions` |
| Build and sign a delegation (domain, cap per quest, optional expiry) | `delegations.ts` `buildDelegation`, `signing.ts` `signDelegation` |
| Publish a signed delegation, list what a wallet published or carries | `publication.ts`, `published-delegations.ts` |
| Cycle warning | `cycles.ts` `findCycle` |
| Revoke (user op from the wallet, no bundler) | `revocation.ts` |

## Flow

1. Total per quest: the wallet sets the TRUST its delegates may spend for it on one quest
   (e.g. 10).
2. Choose delegates: search or pick from suggestions; each shows its past personal votes as a
   signal of how it will vote.
3. Split: a slider per delegate gives its share; cap per quest = total × share.
4. Domain per delegation: every quest of Intuition.box Quest, or one quest.
5. Sign: one EIP-712 signature per delegate, from the voting account (the wallet signs for it).
   Each delegation is then published.
6. Budget: the page suggests funding the voting account (see [voting-account.md](voting-account.md)).
7. List: current delegations with delegate, domain, cap, used on which quests; "Revoke" on each.

## Rules carried from the ADRs

- Delegations add up when they overlap (a general one and a one-quest one both spend).
- No expiry by default.
- A delegate deposits only, once per quest per delegation, inside start + 3 days .. end - 1 day,
  on quests the verifier (a quest admin of `VITE_QUEST_ADMINS`) validated by holding shares on
  their schedule triples, as the app already requires to show a quest as scheduled.

## Open points [DRAFT - input wanted]

1. Is the total per quest set first (sliders split it), or a cap per delegate (total = sum)?
2. Past votes signal: which view (last N quests, agreement with the final result, both)?
3. Changing a delegate's cap: revoke and re-sign (one user op + one signature) shown as one
   action "Edit"?
4. Does the page show who carries my voice further (relays), or only my direct delegates?
5. Can a wallet receive voices without any opt-in, or does it see an inbox of voices it carries?
