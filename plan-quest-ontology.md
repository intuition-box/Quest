# plan — Quest ontology: "best of", community proposals, weekly schedule

Follows `plan-quest-rework.md`. Branch `rework/quest` (PR intuition-box/Quest#1).

## Rules (from the subDAO discussion)

- One quest every week. $250 split between three winners.
- Quests 1 and 2 are chosen by the team:
  1. Give actionable feedback.
  2. Implement one of the feedbacks from quest 1 and open a PR.
- From quest 3 on, the community proposes the quests.

## Ontology

Every quest and every entry is a URL atom: a pinned schema.org Thing with `name`,
`description` and `url`.

| Claim | Who | Meaning |
|---|---|---|
| `(entry, "best of", quest)` | anyone, while the quest is live | an entry; staking FOR / AGAINST is the vote |
| `(quest, "best of", "Intuition.box Quest")` | anyone | a quest proposal; staking FOR / AGAINST ranks proposals |
| `(quest, starts_on, <date>)`, `(quest, ends_on, <date>)` | admins | schedules the quest (1 week) |
| `(quest, total cash prize, "250 USDC")`, `(quest, First / Second / Third Place, <amount>)` | admins | reward |

- The quest atom's `url` is the external brief (GitHub issue, Discord post, doc).
- The entry atom's `url` is the deliverable (PR, video, article…).
- Schedule and reward triples count only when an admin created them, so nobody else
  can schedule a quest or change its reward.
- A quest without an admin `starts_on` is a **proposal**. With one, it is upcoming, live
  or ended (end = `ends_on`, or start + 7 days).
- Labels are resolved on the graph at runtime. Missing atoms ("best of",
  "Intuition.box Quest", date and amount values) are pinned and created on first use.
- Dates are stored as ISO `YYYY-MM-DD` (BuildProof stored locale dates).

## App changes

1. `consts/general.ts`: `BEST_OF`, `QUEST_COLLECTION`, `QUEST_DURATION_DAYS`, the default
   reward and split. Remove `has tag` / `best entry`.
2. Admins: an address list in `VITE_QUEST_ADMINS` replaces the BuildProof user and domain
   API (`217.154.8.211`).
3. `useQuests`: lists `(*, best of, Intuition.box Quest)`, reads only admin-created schedule
   triples, adds the `proposed` status and the brief URL.
4. **Propose a quest** (`/app/propose`, any connected wallet): title, description,
   brief URL, optional image.
5. **Proposals** (`/app/proposals`): vote on the proposals with the existing stake UI.
6. **Submit an entry** on a live quest's page: name, URL, short note.
7. **Schedule a quest** (`/app/schedule`, admins): pick a proposal, start date
   (end = +7 days), reward of $250 split 125 / 75 / 50.
   Replaces the BuildProof new-hackathon form, which needed the domain-funds API.
8. Home: `Proposed` filter and pill, a "Propose a quest" call to action, and copy for the
   rules above. Quest page: brief link, entry form, no "graph coming soon".

## Verification

- `bun run build`; typecheck has no new errors.
- On testnet: propose a quest, schedule it, submit an entry, check the lists. This needs a
  funded wallet and `INTUITION_PIN_API_KEY`, so the user runs it.
- Screenshots of the new pages.

## Member-weighted winner split (added)

- Members: `(account, is member of | is a member of, intuition.box | Intuition Box)` with a
  FOR stake from a quest admin. Mainnet already has `twood.eth` and `antonlin.eth` in this
  form; they count once an admin stakes on their claim.
- Score of an entry = Σ over members of (FOR share − AGAINST share), each member's stakes on
  the quest normalised to 100%. Floored at 0.
- Top 3 entries share the reward pro rata to their score. Fixed place amounts are no longer
  written when scheduling.
- Vote page: a perspective dropdown above the existing list re-sorts it and swaps each row's
  TVL and FOR / AGAINST counts (Global: everyone's net TRUST / Intuition.box members). Details page: live split from the member perspective.
- Testnet seed: wallets 1–8 are members, 9–10 are not (their votes don't count).
