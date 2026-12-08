# 0023 — A delegate's History shows the votes it cast for others

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Extends:** 0020 (the History filter)
**Details:** `apps/quest/app/lib/delegation/redeemed-votes.ts`, `apps/quest/app/lib/hooks/useRedeemedTxs.ts`, `apps/quest/app/lib/hooks/useActivityFeed.ts`

## Context

Since ADR 0020 the History of a profile filters the indexer's signals on
`_or: [account_id = wallet, deposit.receiver_id = wallet]`. An owner sees the votes a delegate cast
for it, but the delegate does not: the delegate who redeemed is only the transaction's sender, and
the indexer stores no sender for a transaction (a deposit has `sender_id`, the voting account, and
`receiver_id`, the owner). On 13579, `0xE596096F4176b682E300d73963e7B04B383C1AA1` redeemed tx
`0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189`, five deposits for
`0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88` and five for `0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551`
on quest `0x1c60bb00…a918f8` (two owners' chains in one transaction); its History lists none.

## Decision

- **The transactions a wallet redeemed** come from the `DelegationManager`'s
  `RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, Delegation delegation)`
  (framework v1.3.0, `IDelegationManager.sol`), filtered on the indexed `redeemer = wallet`, from
  the enforcer's `deployBlock` in the manifest to `latest`: one `eth_getLogs` per History load,
  through the batched delegation client (ADR 0019). The distinct transaction hashes, lowercase as
  the indexer stores them, are kept 30 s, retried once, not refetched on focus (`DELEGATION_QUERY`).
- **The History filter gains a third branch**, `deposit.transaction_hash _in <those hashes>`,
  beside the wallet's own signals and the deposits it received. It is one query, so a signal two
  branches match comes back once: an owner who also redeems a chain gets no duplicate.
- **The History waits for the hashes** before it subscribes, so the votes cast for others arrive
  with the first load and are not flagged as new. A failed log read leaves the third branch out;
  the History still shows the wallet's own activity.
- **Rows render as in ADR 0020**: "<owner wallet> voted FOR <entry> · cast by <delegate>", the
  owner from `signalAccount`, the delegate from `useRedeemers`. `ActivityFeed` is unchanged.
- **Only the History** (the `account` feed) reads the logs. The global feed and a quest's feed
  already show every delegated vote and are unchanged.

## Alternatives considered

- **The enforcer's `DelegationUsed`**: it carries `wallet` and `redeemer`, but neither indexed. A
  read for one redeemer would fetch every use since the deployment and filter in the browser;
  `RedeemedDelegation` is filtered by the node on the `redeemer` topic.
- **Reading every transaction's sender** of the global delegated deposits to find the wallet's:
  one `getTransaction` per delegated vote ever cast, growing with the app.
- **Merging a second indexer query into the feed**: the same rows, with a merge and a dedup in our
  code where one `_or` does both.

## Consequences

- A vote the delegate casts for others shows on the next read of the hashes: the next mount of
  its History once the 30 s have passed, not live like its own votes (`DELEGATION_QUERY` does not
  refetch on focus or re-render).
- The `_in` list grows with the wallet's redemptions; at one transaction per quest cast it stays
  small. The log range grows with the chain from `deployBlock`; the scan of ADR 0019 already
  makes the same call for approvals.
- A wallet that redeemed nothing pays one `eth_getLogs` that returns nothing.
