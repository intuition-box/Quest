# 0020 — Delegated votes in the activity feed and the profile History

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Supersedes in part:** 0016 (the "cast by" source), 0019 (the `RedeemedDelegation` scan of `cast-history.ts`)
**Details:** `apps/quest/app/lib/delegation/delegated-votes.ts`, `apps/quest/app/lib/hooks/useActivityFeed.ts`, `useRedeemers.ts`, `apps/quest/app/components/activity/ActivityFeed.tsx`, `apps/quest/app/lib/intuition/queries.ts` (`SUB_ACTIVITY_SIGNALS`)

## Context

ADR 0016 assumed a delegated deposit shows in the indexer under the owner's wallet, and marked
"cast by" from the `RedeemedDelegation` logs. The testnet indexer says otherwise. For tx
`0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189` on 13579, `signals.account_id`
and `deposit.sender_id` are the owner's voting account (`0x2c2fD7d0…3197`), `deposit.receiver_id` is the
owner's wallet (`0xCd62c554…ae88`), and the transaction's sender, the delegate who redeemed, is
`0xE596096F…1AA1`. So the profile History (`account_id = wallet`) missed delegated votes, and the
global Activity feed showed them under the voting account's address.

## Decision

- **A delegated signal is a deposit whose `sender_id` differs from its `receiver_id`.** It reads
  as the owner's vote: the account shown is the receiver wallet, with its label and image as for
  any account, and the row says "cast by <delegate>". The same in the global feed, a quest's feed
  and the profile History. Withdrawals are unchanged.
- **The query** selects `deposit { sender_id receiver_id receiver { id label image } }` on the
  signals subscription, the only change to Jeremie's query. History with `account` filters
  `_or: [account_id = wallet, deposit.receiver_id = wallet]`.
- **The delegate** is `getTransaction(hash).from` of the delegated transaction, read once per
  distinct hash through the batched delegation client (ADR 0019), so a load is one JSON-RPC batch.
  Each hash is cached for the session: the feed's polls add no read. A failed read leaves that row
  without the mark; the feed works.
- **The logic** is `delegated-votes.ts` (detect, attribute, list hashes, read senders), tested on
  fixtures shaped like the indexer rows above. `ActivityFeed` calls `useRedeemers` on its events and
  passes each row the existing `castBy`; its own `castBy` prop is dropped, as the profile no longer
  passes one.
- **Removed:** `cast-history.ts` and `useCastBy`, the `RedeemedDelegation` scan: it needed the
  voting account and a log scan, and served the profile only.

## Alternatives considered

- **Keep the log scan for the profile**, and the sender read for the global feed: two sources for
  one mark. The global feed holds every owner, so a scan rooted at one voting account cannot serve it.
- **Resolve the owner from the voting account** through the chain: the indexer already gives the
  receiver.
- **Read the redeemer in the indexer**: the indexer has no field for it.

## Consequences

- A deposit someone else pays for a wallet outside a delegation also has sender != receiver, so
  it reads as the wallet's vote "cast by" the sender. The MultiVault only allows this where the
  receiver approved it; the voting account's `approve(…, 1)` is the case we build.
- One `getTransaction` per delegated transaction on first sight; an RPC refusal costs only the mark.
- A wallet's own History no longer lists a delegate's votes under the delegate's carried voices
  (those are signals of the voting account, shown under the owner).
