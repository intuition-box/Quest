# The DAO and its content types

Status: brainstorm, 2026-12-11. Owners: Saulo (product, words, navigation) and Jérémy (the
on-chain side). Related: [CONTEXT.md](../CONTEXT.md),
[plan/quest-ontology.md](../plan/quest-ontology.md), ADR 0098 (on-chain names keep their old
word), and the information architecture item in [plan/uxui-foundation.md](../plan/uxui-foundation.md).

## Goal

The app started as Intuition.box Quest, and its name, menu and words still say so. It is the
intuition.box DAO's app, which `CLAUDE.md` says grows module by module, quests first, then
delegation, voting, proposals, a members directory, payments and more. This brainstorm makes the
DAO the product and quests its first content type, and gives every content type the same shape,
so the next one slots in without a second set of pages.

## Today

**One thing, several places.** On-chain a quest and a proposal are the same atom
([plan/quest-ontology.md](../plan/quest-ontology.md)).

| Claim | Who | Means |
|---|---|---|
| `(quest, best of, Intuition.box Quest)` | anyone | the quest is on the list, as a proposal |
| `(quest, starts_on, date)`, `(quest, ends_on, date)` | an admin | it is scheduled, so upcoming, then live, then ended |
| `(entry, best of, quest)` | anyone, while it is live | an entry, voted on with FOR and AGAINST |

The app splits that one object across five places.

- **Quests** (`/app`), whose list already has a Proposals filter.
- **Proposals** (`/app/proposals`), the same proposals, ranked with FOR and AGAINST.
- **Propose a quest** (`/app/propose`), reached from the sidebar, the home page's hero, the home
  page's "Propose the next quest" card and the Proposals page's header.
- **Schedule a quest** (`/app/schedule`), in the sidebar for admins.
- **All claims** (`/app/vote-list`), every claim on the graph to vote on, a raw protocol view.

**Quest is the frame.** The browser title, the "Quest" badge beside the logo, the home page's
heading, the app name WalletConnect shows a wallet, the docs ("Quest docs") and the onboarding's
chapters all say Quest. About 3,200 lines of code mention quests. Nearly all are about quests
and stay right.

**A second content type already exists.** A membership is nominated with
`(account, is member of, intuition.box)`, which anyone stakes FOR or AGAINST, and an approver's
FOR stake decides it. It has its own page and its own shape.

**The DAO already has an atom.** `intuition.box` is the object of every membership claim.

## The idea

### The DAO is the product, quests a content type

- The app is intuition.box (open point 2). Its home shows the DAO now, with the live quest,
  what waits for your vote and your delegates.
- Quests is one entry in the menu. Payments or polls sit beside it later.

### One lifecycle for every content type

Every content type moves through the same stages. A proposal is the first stage, not a content
type of its own.

| Stage | Quest | Membership | Later, a payment |
|---|---|---|---|
| Proposed | on the list, not scheduled | nominated | requested |
| Decided | an admin schedules it | an approver backs it | approved |
| Live | its session runs, with entries and votes | a member | being paid |
| Ended | winners and payout | leaves, or is removed | paid |

### What a content type defines, and what they share

In `packages/core`, a content type is a definition with no React.

- Its list atom and predicate (`Intuition.box Quest`, `best of`), and what it belongs to (the
  `intuition.box` atom).
- How its stage is read from claims. For a quest, from the admin-held `starts_on` and `ends_on`.
- Who decides (admins, approvers), and who may act in each stage.
- Its words, singular and plural, and what proposing one is called.

In the app, every content type is shown by the same parts.

- A list with a tab per stage and a search. Today's quest list, with a Proposed tab in place of
  the Proposals page.
- A card with its stage. Today's quest card.
- An item page with tabs. Today's Overview, Vote, Details and Activity.
- One way to propose, from the list's header.
- The decision as an action on a proposed item (Schedule, for a quest), not a menu entry.

The shared parts are built from the quest pages as they are, then Membership moves onto them.
That gives two real content types before a third is designed.

### Navigation

| Menu | Holds |
|---|---|
| Home | the DAO now |
| Quests | Live, Upcoming, Proposed and Ended, with "Propose a quest" in its header, the only place |
| Members | the members, and the nominations as Proposed |
| Delegations | who lends their voice to whom |
| Activity | what happened, for every content type |
| Profile, Docs | as today |

Get started and All claims leave the menu. Home links to the onboarding until it is done, and
All claims moves out of the main menu (open point 6).

### Routes

`/app/quests`, `/app/quests/:id/overview` and the rest, plural like the menu. Today's
`/app/quest/:id/...` and `/app/proposals` redirect to them, so shared links keep working.

### What stays

- **On-chain names.** The `Intuition.box Quest` list atom, `best of`, `QuestVoteEnforcer` and the
  deployed contracts keep their names. Renaming the list atom would cut off every quest, vote and
  delegation made so far, since a delegation's domain is the list atom's term ID. ADR 0098 made
  the same choice for the delegation account. The app shows the list as Quests.
- **Delegations stay per quest list.** A delegation's domain is the quest list or one quest
  (glossary, Domain), and `QuestVoteEnforcer` checks it. Delegating across the whole DAO, or for
  another content type, needs a contract change and a plan of its own.
- **The quest modules.** `quests/` in the app and in `packages/core` stay the quest content
  type's home. The shared parts go to a new module, named by open point 1.

## Words to settle first

`CLAUDE.md` asks for a glossary entry before a name in the code.

- **DAO.** intuition.box, the organization the app serves. Its atom is `intuition.box`. Avoid
  platform.
- **Content type** (a working name). A kind of thing the DAO proposes, decides and runs, such as
  a quest or a membership. Its word is open point 1.
- **Proposal.** Changes from "a quest no admin has scheduled yet" to the first stage of any
  content type, put forward and not yet decided. "A quest proposal" stays a fine phrase.
- **Stage.** Proposed, decided, live, ended. Avoid status, and phase, which the glossary already
  keeps away from sessions.

## Phases

1. **Words.** The glossary entries above, agreed with Jérémy.
2. **Naming and navigation, with no data change.** The product's name and badge, Home as the
   DAO's front page, the menu above, Proposals folded into Quests as its Proposed tab, one way to
   propose, Schedule as an action on a proposed quest, and the new routes with redirects.
3. **The shared parts.** The content type definition in `packages/core`, and the list, card, item
   page and propose flow in the app, built from the quest pages.
4. **Membership on the shared parts.** Nominations become the Members page's Proposed tab.
5. **Later.** A third content type, and DAO-wide delegation if the contract changes.

## Open points

1. **The word for a content type.** "Content type" is a CMS word. Others are "track", "program"
   and "initiative". It names a module in the code and may show in the interface.
2. **The product's name.** "intuition.box" alone (recommended), or "intuition.box DAO". The badge
   beside the logo goes, or reads DAO. The browser title, WalletConnect's app name and the docs'
   name follow.
3. **Proposals.** Each content type's Proposed tab (recommended), and later also a DAO-wide list
   of what waits for a decision, on Home, once there are two content types.
4. **Home's content.** What the DAO's front page shows first, and for whom, a visitor, a member
   or a delegate.
5. **Routes.** Plural `/app/quests/:id` (recommended), and whether `/app` stays the prefix.
6. **All claims.** The developers' docs (recommended), a tools page, or removed.
7. **Decisions by admins.** An action on each proposed item (recommended), or an admin area as
   well.
8. **The repository's name.** `intuition-box/Quest` on GitHub, renamed or kept. GitHub redirects
   the old URL.
