# The DAO, its content types and one composer

Status: brainstorm, 2026-12-11. Owners: Saulo (product, words, navigation), with Jeremie.
Related: [CONTEXT.md](../CONTEXT.md), [plan/quest-ontology.md](../plan/quest-ontology.md),
[brainstorm/discord-notifications.md](discord-notifications.md), ADR 0098 (on-chain names keep
their old word), and the information architecture item in
[plan/uxui-foundation.md](../plan/uxui-foundation.md).

## Goal

The app started as Intuition.box Quest, and its name, menu and words still say so. It is the
intuition.box DAO's app, which `CLAUDE.md` says grows module by module, quests first, then
delegation, voting, proposals, a members directory, payments and more.

This brainstorm makes the DAO the product and quests its first content type, and shapes the app
the way Linear shapes its own. One composer creates every content type. One list engine shows
them. One item page lays each out. One command menu reaches everything, from the keyboard too. The
links that say "Propose a quest" in four places go, along with every page that shows the same
thing as another.

## Today

**One thing, several places.** On-chain a quest and a proposal are the same atom
([plan/quest-ontology.md](../plan/quest-ontology.md)).

| Claim | Who | Means |
|---|---|---|
| `(quest, best of, Intuition.box Quest)` | anyone | the quest is on the list, as a proposal |
| `(quest, starts_on, date)`, `(quest, ends_on, date)` | an admin | it is scheduled, so upcoming, then live, then ended |
| `(entry, best of, quest)` | anyone, while it is live | an entry, voted on with FOR and AGAINST |

The app spreads that one object over five places.

- **Quests** (`/app`), whose list already has a Proposals filter.
- **Proposals** (`/app/proposals`), the same proposals, ranked with FOR and AGAINST.
- **Propose a quest** (`/app/propose`), linked from the sidebar, the home page's hero, the home
  page's "Propose the next quest" card and the Proposals page's header.
- **Schedule a quest** (`/app/schedule`), in the sidebar for admins.
- **All claims** (`/app/vote-list`), every claim on the graph to vote on, a raw protocol view.

**Three forms create things, each its own way.** Propose a quest asks for a title, what to do, a
brief link and a cover image. Nominate someone, on the Members page, asks for an account and a FOR
stake. Submit an entry, on a live quest, asks for a title, a link and a short note.

**Quest is the frame.** The browser title, the "Quest" badge beside the logo, the home page's
heading, the app name WalletConnect shows a wallet, the docs ("Quest docs") and the onboarding's
chapters all say Quest. About 3,200 lines of code mention quests, nearly all about quests, and
those stay right.

**A second content type already exists.** A membership is nominated with
`(account, is member of, intuition.box)`, which anyone stakes FOR or AGAINST, and an approver's
FOR stake decides it. The DAO already has its atom, `intuition.box`.

## The model

### The DAO is the workspace

In Linear a workspace holds everything. Here the DAO does. The app is intuition.box (open point
2), its home is the DAO now, and the content types sit side by side in the menu.

### Content types, and what they are made of

| Content type | Is proposed by | Is decided by | Runs as | Children |
|---|---|---|---|---|
| Quest | anyone, with a brief | an admin, who schedules it and sets the reward | a weekly session with entries and votes | entries |
| Membership | anyone, naming an account | an approver's FOR stake | a member, whose vote picks winners | none |
| Entry | anyone, while its quest is live | the vote at the end of the session | ranked among the quest's entries | none |
| Payment (later) | a member or an admin | admins | a transfer | none |
| Poll (later) | a member | the members' votes | a vote on options | none |

An entry is to a quest what a sub-issue is to an issue in Linear. It belongs to one parent, and
it is created from the parent or names it in the composer.

### One lifecycle, with fixed stages

Linear lets each team name its statuses but keeps them in fixed categories (backlog, unstarted,
started, completed, canceled, and triage before them), and every view, icon and filter reads the
category. The DAO does
the same with stages.

| Stage | Means | Quest | Membership | Entry |
|---|---|---|---|---|
| Proposed | put forward, not decided | on the list, not scheduled | nominated | submitted |
| Scheduled | decided, not running yet | upcoming | (skipped) | (skipped) |
| Live | running | its session | a member | in the vote |
| Ended | done | winners and payout | left, or removed | ranked, maybe a winner |
| Declined | decided against, or withdrawn | (open point 3) | not approved | (none) |

A proposal is the first stage of any content type, not a content type of its own. "Proposals"
stops being a page.

### Words to settle first

`CLAUDE.md` asks for a glossary entry before a name in the code.

- **DAO.** intuition.box, the organization the app serves. Its atom is `intuition.box`. Avoid
  platform.
- **Content type** (a working name). A kind of thing the DAO proposes, decides and runs. Its word
  is open point 1.
- **Proposal.** Anything put to the DAO, of any content type, until it is decided. "A quest
  proposal" stays a fine phrase.
- **Stage.** Proposed, scheduled, live, ended or declined. Avoid status, and phase, which the
  glossary already keeps away from sessions.

## The composer

One editor creates every content type, the way Linear's composer creates every issue.

### How it opens

- **A "New" button at the top of the sidebar**, the only one, with its shortcut shown on hover.
- **`C` from anywhere**, as in Linear.
- **The command menu**, with one line per content type ("New quest proposal", "Nominate a
  member", "Submit an entry").
- **A link.** `?new=quest` on any address opens it over the page, and fields can be prefilled
  (`?new=quest&title=…`), so a Discord post or the docs can say "propose a quest" with one link.
- **From context, prefilled.** "Submit an entry" on a live quest opens it with the type Entry and
  the quest chosen. An empty list offers it with its own type. Nothing else on the page says
  "propose".

### What it looks like

A dialog over the current page, in Wave UI's `Dialog`.

- **The type**, first, as a dropdown (Wave UI's `Select`), with Quest, Membership and Entry, and
  later Payment and Poll. Changing it changes the fields below and keeps what they share (title,
  description).
- **The title**, large, then the **description**, as in Linear.
- **The type's own fields as a row of pills**, each opening a small picker. A quest has its brief
  link and cover image. A membership has the account (the account picker). An entry has its quest
  and its link. Every content type that stakes shows the stake.
- **A footer that says what publishing does on-chain**, before anything is signed. "Publishes
  the quest and its claim, then stakes 0.01 tTRUST FOR it. One wallet popup." It reads the same
  plan the operations panel shows while it runs.
- **Publish** (`⌘↵`), and a "create another" switch to keep the composer open, as in Linear.

### What it keeps

- **A draft per content type**, in the browser, so closing it loses nothing.
- **One schema per content type**, in zod, the same one `packages/core` uses to build the atoms
  and claims. A field the schema refuses is said beside the field.

### After publishing

A toast with a link to the new item, and the composer closes, unless "create another" is on.

## Views

One list engine shows every content type, the way Linear shows every issue.

- **Grouped by stage**, in the stage order, with the empty stages folded.
- **Two layouts**, a list (one compact row per item) and a board (one column per stage). The board
  shows the lifecycle at a glance, from Proposed to Upcoming, Live and Ended.
- **Filters**, in a bar above the list, by content type, stage, proposer, backed by me, voted by
  me, members only. Every filter is in the address, so a view can be shared.
- **Display options.** The layout, the order (support, newest, ending soon) and the grouping.
- **Peek.** Space, or a click with a modifier, opens an item in a side panel without leaving the
  list.
- **Views across content types.** "To decide" gathers every proposal of every content type, for
  members and admins, as Linear's triage does. "Mine" gathers what I proposed, backed or voted on.

## The item page

One layout for every content type, as Linear's issue page.

- **The main column.** The title and the stage, the description, then the content type's own
  body. A quest shows its entries and the vote. A membership shows the account and its support.
- **The activity**, at the bottom of the main column, read from the graph. Who proposed it, who
  backed it FOR or AGAINST, who scheduled it, each entry, the votes and the winners. The graph is
  the log.
- **The properties panel**, on the right, with the content type, the stage, who proposed it and
  when, the dates and the reward, the support, and links to the brief and the explorer.
- **The actions, where they apply.** Back it with FOR or AGAINST. An admin's decision (Schedule,
  set the reward, Decline) sits in the panel of a proposed item, so "Schedule a quest" leaves the
  menu.

Today's quest tabs (Overview, Vote, Details, Activity) become sections of that one page, or stay
as tabs (open point 4).

## The command menu

`⌘K`, built from Wave UI's `Dialog` and `Autocomplete`, since Wave UI has no command menu of its
own.

- **Go to** every page.
- **Create** each content type, which opens the composer.
- **Search** items by title and accounts by name or address.
- **Act.** Connect or switch the wallet, switch the theme, copy my address.

The shortcuts show in the menu beside each line, with Wave UI's `Kbd`. `C` opens the composer,
`⌘K` the menu and `/` search. `G` then a letter goes somewhere (`G Q` quests, `G M` members), `J`
and `K` move in a list, and `?` lists them all.

## The inbox

What needs me, as in Linear's inbox. A delegate cast for me and I can still change it. The last
day of a session opened, which is mine alone. A proposal I backed was scheduled or declined. An
entry I backed won. Someone nominated me, or I was approved. A delegation I hold is about to
expire. The same events feed the Discord bot of
[brainstorm/discord-notifications.md](discord-notifications.md), so they are read once.

## Navigation

The sidebar, as Linear's.

| Part | Holds |
|---|---|
| Top | the DAO (logo and name), then the New button and search |
| Me | Inbox, Mine, Profile (my accounts, my delegates, the voices I carry) |
| The DAO | Quests, Members, and later Payments and Polls, then Delegations and Activity |
| Bottom | Docs, Get started until it is done, the wallet |

Proposals leaves the menu, since it is a stage now, and so do Propose a quest (the New button),
Schedule a quest (an action on a proposed quest) and All claims (open point 7).

Pages lose their headers' buttons. A page's header holds its breadcrumb and its view controls
(filters, display), as in Linear. The wallet moves out of the top bar (open point 6).

## Addresses

No `/app`. The app is the site.

| Address | Shows |
|---|---|
| `/` | Home, the DAO now |
| `/quests` | the quests view, with its filters in the query |
| `/quests/<term ID>` | one quest, with its sections (`/quests/<term ID>/vote` while tabs stay) |
| `/members`, `/delegations`, `/activity`, `/inbox`, `/profile` | the other views |
| `/docs` | the documentation, as today |
| any address with `?new=<content type>` | the composer, over that page |

An item's address uses its term ID, never its name (`CLAUDE.md`). A readable slug may follow it
(`/quests/0x1c60…/give-actionable-feedback`) and is ignored when the page loads, as Linear's
addresses carry the issue's title.

Old addresses keep working. A link already shared, in Discord or the docs, to
`/app/quest/<term ID>/vote` sends the browser on to `/quests/<term ID>/vote`, `/app/proposals` to
`/quests?stage=proposed`, `/app/propose` to `/quests?new=quest`, and any other `/app/…` to the
same address without `/app`.

## In the code

One source of truth per idea, as `CLAUDE.md` asks.

- **`packages/core`** holds a registry of content types, with no React. For each one, its words
  (singular, plural, what creating one is called), its zod schema, how to build its atoms and
  claims from the schema's fields, how to read its stage from claims, who decides, its list atom
  and predicate, and its parent type (an entry's is the quest).
- **`apps/web/src/components/`** holds the composer, the view engine (list, board, filters,
  display, peek), the item page (layout, properties panel, activity), the command menu and the
  shortcuts.
  Each content type registers its fields and its body, the only React it adds.
- **The modules stay.** `quests/` and `members/` keep what is theirs, and plug into the shared
  parts.
- **Publishing reuses what exists.** The composer runs the content type's plan through the same
  transaction steps and operations panel the app uses today.

## What stays on-chain

- **Names.** The `Intuition.box Quest` list atom, `best of`, `QuestVoteEnforcer` and the deployed
  contracts keep their names. Renaming the list atom would cut off every quest, vote and
  delegation made so far, since a delegation's domain is the list atom's term ID. ADR 0098 made
  the same choice for the delegation account. The app shows the list as Quests.
- **Delegations stay per quest list.** A delegation's domain is the quest list or one quest
  (glossary, Domain), and `QuestVoteEnforcer` checks it. Delegating across the whole DAO, or for
  another content type, needs a contract change and a plan of its own.

## Phases

1. **Words.** The glossary entries, agreed with Jeremie.
2. **The shell.** Addresses without `/app`, with the redirects. The sidebar above, with the New
   button and search. Every "Propose a quest" link removed, All claims and Schedule out of the
   menu. The command menu for going places, and the shortcuts.
3. **The composer.** Quest proposals, nominations and entries, the three forms that exist today,
   with the type dropdown, drafts and the `?new=` link. The three old forms go.
4. **The view engine.** Quests on it, with Proposed as a stage, then Members. The Proposals page
   goes.
5. **The item page.** The properties panel, the activity, the decisions as actions. The quest
   page moves onto it.
6. **The inbox**, with the Discord bot reading the same events.
7. **Later.** Payments and polls, each a new entry in the registry, and DAO-wide delegation if the
   contract changes.

## Open points

1. **The word for a content type.** It names the registry in the code and the dropdown's label.
   "Type" alone may be enough in the interface. Others are "track", "program", "initiative".
2. **The product's name.** "intuition.box" alone (recommended), or "intuition.box DAO". The badge
   beside the logo goes, or reads DAO. The browser title, WalletConnect's app name and the docs'
   name follow.
3. **Declined.** Whether a proposal can be declined on-chain (an admin's AGAINST stake, or a claim
   of its own), or simply stays proposed. Linear's canceled has no equivalent today.
4. **The item page.** One page with sections, as Linear's (recommended), or today's tabs.
5. **The list's default.** Compact rows, as Linear's (recommended for proposals), or today's
   quest cards, and whether the board is the default for quests.
6. **The wallet.** At the bottom of the sidebar, with the account's face and menu (recommended),
   or in the top bar as today.
7. **All claims.** The developers' docs (recommended), a tools page, or removed.
8. **Short identifiers.** Linear's `ENG-123` comes from a counter. Ours are term IDs, and a
   counter would be a second key the graph doesn't hold. The readable slug covers most of the
   need.
9. **The repository's name.** `intuition-box/Quest` on GitHub, renamed or kept. GitHub redirects
   the old URL.
