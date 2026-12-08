# Discord notifications

Status: brainstorm, 2026-12-08. Follows the liquid democracy review of 2026-12-08. Related:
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
