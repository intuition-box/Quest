# Discord notifications

Status: first version built on `feat/discord-notifications`, 2026-12-08 (see "Built" at the end): option C,
one public channel. The open points keep the choice made for each, to confirm. Follows the liquid democracy review of 2026-12-08. Related:
[plan/delegate-phase.md](../plan/delegate-phase.md) ("Owners are not notified in v0.1"),
ADRs 0004, 0012, 0015.

## Goal

An owner keeps the last word on its voice (ADR 0004): it can withdraw and re-split what a delegate
placed, and the last 24 hours are for owners only. That only works if the owner knows a delegate
cast for it. Today a cast shows in the profile's History and nowhere else. A bot in the
Intuition.box Discord server tells each person what happened to their voice, in time to act.

## Events

| Event | To | When | Source |
| --- | --- | --- | --- |
| A delegate cast for you | the owner | at the cast | `RedeemedDelegation` + `DelegationUsed` (canonical DelegationManager, ADR 0008) + `Deposited` |
| The last day opened | every owner with a delegated cast on the quest | end − 1 day | the quest's `ends_on` timestamp atom |
| You carry a new voice | the delegate | when the delegation is published | the `(delegation, delegates to, delegate)` claim |
| Delegates can vote | every delegate with a usable voice | start + 3 days | the quest's `starts_on` timestamp atom |
| Your voting budget is low | the owner | balance under 3 casts (the profile's alert, ADR 0015) | the voting account's balance |

The first two matter most: they are what makes the last word usable.

### What a message says

- **Cast for you**: the quest, the delegate, the split it cast (entry, FOR or AGAINST, percentage),
  and a link to the quest page. For a relay chain, the redeemer (the leaf delegate), as the
  resolution script does (ADR 0022).
- **Last day**: where your voice stands on the quest (your own stake and each delegate's part,
  normalised to 100 %), and the deadline in UTC.
- **New voice**: the owner, the domain (every quest or one quest) and the cap per quest.

## Who gets a message: wallet to Discord

The bot needs each wallet's Discord account.

| Option | How | For | Against |
| --- | --- | --- | --- |
| **A. Atlas** | Atlas already links a Discord id and wallets on each user (`User.discordId`, `Wallet`) | no new linking step; one identity for Intuition.box | Atlas's user endpoint needs a session today: it needs a server-to-server endpoint, and consent to share the Discord id with Quest |
| **B. Quest's own link** | the user runs `/link` in Discord and signs a message with the wallet | no dependency on Atlas | one more step per user; a second store of the same link |
| **C. No link** | the bot posts in a public channel, naming wallets | nothing to build on identity | noisy, and nobody is pinged |

Leaning: A, with C as the first version (a `#quest-votes` channel that posts each cast), since C
needs no identity at all and already makes casts visible.

## Where it runs

On the app server, next to the Quest publisher (ADR 0027): it already runs, holds secrets and
reads the chain. The bot only reads the chain and writes to Discord; it holds no wallet key.

- A poller reads the logs from the last block it handled (kept on disk), so a restart loses
  nothing and sends nothing twice.
- Timed events (delegates can vote, last day) are computed from the admin-held timestamp atoms,
  as `readDelegationWindow` does.
- The bot token stays in the git-ignored `.env`, like the publisher's.

## Privacy

- Votes are already public on chain. A direct message tells the owner nothing others cannot read.
- A public channel links a Discord name to a wallet only if the message names the Discord user.
  Option C names wallets only.
- Notifications are opt-in per user, and each kind can be muted.

## Open points [DRAFT - input wanted]

1. Direct messages, a public channel, or both? A server member can block direct messages from
   bots, so a channel is the fallback either way.
2. Atlas as the source of the wallet-to-Discord link: does Atlas expose it to Quest, and how does
   the user consent?
3. One message per cast, or one digest per quest when the delegate window closes? A member with
   10 delegates would get 10 messages per quest.
4. Does the bot also notify an owner that its delegate has **not** cast when the window is about
   to close? It tells the owner to vote itself.
5. Later: buttons in the message (open the quest, revoke the delegate). They only link to the
   app: the bot never signs.

## Built (2026-12-08, branch `feat/discord-notifications`)

Option C: the app server posts to one Discord channel through a **channel webhook**, naming
wallets (with their Intuition name when they have one). No bot account, no bot token, no wallet
key, nobody is pinged. Off unless `QUEST_DISCORD_WEBHOOK_URL` is set.

| Event | Built | Note |
| --- | --- | --- |
| A delegate cast for you | yes | one message per transaction, quest and owner, with the split and the owner's deadline |
| The last day opened | yes | names the owners delegates voted for on the quest |
| You carry a new voice | yes | delegations and relays, when published by their signer or by the Quest publisher |
| Delegates can vote | yes | at start + 3 days |
| Your voting budget is low | no | needs a per-owner balance watch; left for the version with direct messages |

Code: `lib/notifications/notices.ts` (the events), `messages.ts` (the words), `notifier.ts` (one
pass: reads, posts, state), `.server/notifier.ts` (webhook, state file, timer), started from
`entry.server.tsx`.

Settings, all server-side: `QUEST_DISCORD_WEBHOOK_URL` (a secret, `.env` only), `QUEST_APP_URL`
(optional, for links), `QUEST_NOTIFIER_STATE` (optional, the state file; on a deployment a path
on a mounted volume), `QUEST_NOTIFIER_INTERVAL_SECONDS` (optional, default 60).

How it behaves:

- **Nothing about the past.** The first pass starts at the latest block and the present time.
- **Nothing twice.** Each message has a key kept in the state file once posted; the block cursor
  moves only when a whole range was handled. A refused post stops the pass; the next one resumes.
- **A long stop is caught up** 20,000 blocks per pass. A timed event more than 6 hours old is
  skipped.
- **Text from the graph cannot ping or format**: names and titles are escaped, mentions are off,
  links are not unfurled.
- Only quests scheduled with timestamp atoms held by a listed admin have timed events: they are
  the only ones with a delegate window.

Choices made on the open points, each to confirm:

1. **A public channel only.** Direct messages need the wallet-to-Discord link (option A or B).
2. **Atlas link**: not started; it needs an endpoint on Atlas's side and the user's consent.
3. **One message per cast**, not a digest. The last-day message is the per-quest summary.
4. **"Your delegate has not cast"**: not built.
5. **Buttons**: not built; messages carry a plain link to the quest's Vote page.

Checked: unit tests of the events, the words and a pass (stand-in chain, indexer and Discord), and
a read-only dry run on testnet that printed the messages for the real casts and delegations since
the enforcer's deployment. Not checked: a real post to Discord (no webhook was configured), and
the timer on a deployed server.
