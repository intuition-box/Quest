# 0014 — How the app plans a delegate's vote

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md` "The delegate's vote in the app"; `apps/quest/app/lib/delegation/delegate-vote.ts`

## Context

ADR 0006 has a delegate vote its own voice and every delegation it carries that is still usable
on the quest, in one transaction, each carried vote scaled down to its cap and to the voting
account's balance, and the app list the delegations it could not use with the reason. It leaves
open what "usable" is checked against, the order of the checks, and what happens when two
carried chains share a delegation or a voting account.

## Decision

- **Usable** means, read from chain state before signing: the window is open by the enforcer's
  inequality on the verified schedule; no link is disabled on the DelegationManager; no link's
  `TimestampEnforcer` is expired or not yet valid at the latest block's time; the quest is in
  every link's domain (the collection, the quest itself, or `(quest, best of, domain)` exists);
  no link's use flag is set on the quest. A chain failing one of them is reported with the
  first reason in that order, after `own-voice` (its root is the delegate's own wallet) and the
  window; then `shares-a-delegation`, `no-split` and `empty-balance`.
- **Shared delegation.** When two carried chains share a link, the first given is voted and the
  second is reported `shares-a-delegation`: the link's use flag would revert the whole
  transaction.
- **Shared voting account.** Two delegations of one owner draw on one balance: the second is
  sized on what the first leaves, and reported `empty-balance` when nothing is left.
- **Size.** Each carried vote is the delegate's own new deposits, scaled by
  `min(lowest cap of the chain's links, balance left) / total`, every line rounded down, a line at
  zero dropped. The delegate's withdrawals are never repeated: a carried vote only deposits.
- **No split.** When the delegate's own vote deposits nothing, no carried vote is cast and each
  usable chain is reported `no-split`. When there is nothing at all to vote, the plan has no call.
- **Order and floors.** The delegate's withdrawals, then its deposits, then each carried vote in
  the order given; each carried line's slippage floor is the shares it gets after the deposits
  before it on the same term, lowered by the entry fee each of them leaves in the vault (ported
  from PR #17).
- The preflight `eth_call` still runs before the wallet signs: the plan is a best reading, the
  chain decides.

## Alternatives considered

- **Revert the whole vote when one chain fails**: one revoked or empty delegation would block
  the delegate's vote, which ADR 0006 rules out.
- **Split the balance evenly between an owner's delegations**: arbitrary, and the first
  delegation's cap may already take less than half.
- **Skip the reads and rely on the preflight**: a single failing chain would make the whole
  preflight fail without saying which.

## Consequences

- A plan reads, per carried chain, one revocation and one use flag per link and one domain
  triple per narrowed link, plus one balance per voting account.
- Between the plan and the transaction, a chain may become unusable (another delegate votes
  first); the preflight then names the revert and the delegate plans again.
