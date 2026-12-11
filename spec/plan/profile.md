# The profile page

Status: plan, decided 2026-12-06, built (step 5); testnet check pending. Part of [quest-delegation.md](quest-delegation.md);
decisions in ADRs 0004, 0012, 0015. Owner of the UI: Maxime.

## Goal

One profile page groups everything a wallet manages, separate from the personal vote: its voting
account ([voting-account.md](voting-account.md)), its delegates (choose, set what each may spend
per quest, revoke), the voices it carries, and its history. Mock-up: Jeremie's "Choose your delegates" (a slider
per delegate, percentage and TRUST per quest).

## What exists

| Piece | Where |
| --- | --- |
| Suggestions: approved members first, then participation matched by term id | `participation.ts` `delegateSuggestions`, `participationSuggestions` |
| Build and sign a delegation (domain, cap per quest, optional expiry) | `delegations.ts` `buildDelegation`, `signing.ts` `signDelegation` |
| Publish a signed delegation, list what a wallet published or carries | `publication.ts`, `published-delegations.ts` |
| Cycle warning | `cycles.ts` `findCycle` |
| Revoke (user op from the wallet, no bundler) | `revocation.ts` |
| Pass on carried voices: relays at the same split, the save's signature count (ADRs 0017, 0018) | `relay-plan.ts`, `carried-voices.ts` |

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

## Decided (2026-12-06)

1. Amounts: a total per quest first, then one slider per delegate (shares sum to 100 %); a
   delegate's cap per quest = total × its share (Jeremie's mock-up).
2. Signal on a delegate: its whole split (FOR and AGAINST, each entry with its percentage of its
   stake) on the last 5 ended quests, read at each quest's snapshot block, with the entries that
   ended in the top 3 marked; no top-3 rate (ADR 0021).
3. Changing a delegate's cap is one "Edit" action: it revokes the old delegation (one user op)
   and signs the new one (one signature), with a line explaining the two popups: a signed
   delegation cannot be modified.
   Built as one editor whose "Save changes" revokes and re-signs every changed delegate
   (ADR 0016).
4. Relays are shown: under a delegate, one line per relay read from the published delegations
   ("relayed to C, quest 5, cap 2"), so the owner sees the whole chain and revokes at the root.
5. Delegations to different delegates are independent: one delegate's cast never blocks
   another's. Only a relay chain shares a use: in A → B → C, once C casts A's voice on a quest, B
   cannot, and the reverse. Delegates of one owner share its voting account's balance.
6. Sections of the profile page, in order: "Voting account" (setup stepper, balance, casts
   covered, top-up, withdraw, low-balance alert), "My delegates" (the delegations I give, with their relays) and
   "Voices I carry" (delegations and relays I received: owner, domain, cap per quest, budget
   left). Receiving needs no signature and no opt-in; the second section is read-only and is
   how a delegate knows it has voices to cast in phase 2.
7. A last section, "History": the existing `ActivityFeed` / `useActivityFeed` filtered on the
   wallet (a small `account` filter added beside `questId`). A delegated deposit is sent by the
   voting account with `receiver = wallet`, so the indexer files it under the voting account:
   the feed reads it as the wallet's vote, "cast by <delegate>" (the transaction's sender), in
   the global Activity feed and here (ADR 0020, superseding the `RedeemedDelegation` source of
   ADR 0016). A delegate's History also lists the votes it cast for others, read as the owner's
   and "cast by" it: the transactions it redeemed come from the `RedeemedDelegation` logs with
   `redeemer = wallet` (ADR 0023). A delegated cast (the delegated votes of one transaction)
   shows as one expandable block, "<delegate> cast 2 voices in <quest>", and chips filter the
   History: All, My votes, Cast for others, Cast for me (ADR 0024). The global Activity and a
   quest's Activity show the same block, without chips (ADR 0025). It is part of the profile
   page, not a page of its own.
8. Delegating passes on every carried voice (ADR 0017): saving "My delegates" also signs, for each
   voice B carries, one relay per delegate at B's shares (carried cap × share). A voice received
   later shows "Pass on to my delegates" in "Voices I carry".
9. No expiry field in v0.1: revocation is the way out (ADR 0017).

