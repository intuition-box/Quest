# 0013 — Planning a delegate's carried vote

**Status:** Accepted
**Date:** 2026-12-06
**Supersedes:** 0006
**Amends:** 0001 ("the delegate's UI suggests voting only for delegators without a position": a delegate votes every usable delegation)
**Details:** `spec/plan/quest-delegation.md` "The delegate's vote in the app"; `apps/quest/app/lib/delegation/delegate-vote.ts`, `vote.ts`, `participation.ts`

## Context

A delegate may carry several delegations, each with its own cap, and votes are weighed by the
percentages of a split, not its volume (`standings.ts` normalises each account to 1). Owners,
delegates included, vote directly from their wallet (ADR 0012). The MultiVault reverts
`MultiVault_HasCounterStake` (`0x332c26cd`) when a deposit's receiver holds the opposite side of
the triple: FOR on `(entry, best of, quest)` while holding its counter-triple, or the reverse.
Verified on testnet and on anvil forks of 13579 and 1155.

## Decision

- **Two transactions.** The delegate votes its own voice directly from its wallet, Jeremie's
  path, unchanged. Then one `redeemDelegations` casts **every** delegation it carries that is
  still usable on the quest, with the delegate's own split: it cannot leave one out. A chain
  rooted at the delegate's own wallet is reported `own-voice`.
- **Usable** means, read from chain state before signing: the window is open by the enforcer's
  inequality on the verified schedule; no link is disabled; no link's `TimestampEnforcer` is
  expired or not yet valid at the latest block's time; the quest is in every link's domain (the
  collection, the quest itself, or `(quest, best of, domain)` exists); no link's use flag is set
  on the quest. A failing chain is reported with the first reason in that order, after
  `own-voice` and the window; then `shares-a-delegation`, `no-split`, `holds-other-side`,
  `empty-balance`.
- **Shared delegation.** When two carried chains share a link, the first given is cast and the
  second reported `shares-a-delegation`: the link's use flag would revert the whole call.
- **Shared voting account.** Two delegations of one owner draw on one balance: the second is
  sized on what the first leaves, and reported `empty-balance` when nothing is left.
- **Size.** Each carried vote is the delegate's split scaled by
  `min(lowest cap of the chain's links, balance left) / total`, keeping the percentages, every
  line rounded down, a line at zero dropped. A carried vote only deposits.
- **No split.** An empty split casts nothing; each usable chain is reported `no-split` and the
  plan has no call.
- **No deposit on the side opposite an owner's position.** On the vault's default curve, read
  live, the planner reads each carried owner's shares on the opposite side of every entry in
  the split and drops that owner's deposit there. The voice is sized on the whole split first,
  then the blocked lines are left out: their share stays unspent, so no entry gets more than the
  delegate's percentage gives it. A voice whose every line is dropped is not cast and is
  reported `holds-other-side`. The plan returns each dropped line as
  `{ owner, termId, entryId, holds }`, so the UI can say "<owner> already holds AGAINST here".
  Each owner is checked on its own positions; the delegate's own position is the vault's
  concern on the direct path.
- **Floors.** The carried call is planned after the delegate's own vote has landed. Each line's
  slippage floor is the shares it gets after the carried deposits before it on the same term,
  lowered by the entry fee each of them leaves in the vault (ported from PR #17).
- The preflight `eth_call` runs before the wallet signs; `MultiVault_HasCounterStake` and
  `MultiVault_RedeemerNotApproved` get a readable cause in `revert-messages.ts`. The app shows
  the amounts before signing and lists each delegation not cast with its reason.
- **Delegate suggestions**: approved members first, then other accounts by participation,
  quests matched by term id; any address can be searched. Naming a delegate at onboarding is
  optional.

## Alternatives considered

- **Pick voices one by one, or a split per voice**: heavier, and not wanted.
- **Revert the whole vote when one chain fails or one account is empty**: one bad delegation
  would block every voice.
- **Split an owner's balance evenly between its delegations**: arbitrary; the first cap may
  take less than half.
- **Skip the reads and rely on the preflight**: the failing `eth_call` names the error, not
  the voice, and blocks every voice.
- **Re-scale the remaining lines up to the cap**: moves the owner's weight to entries the
  delegate weighted less.
- **Withdraw the owner's opposite position first**: a delegate may only deposit (ADR 0004).
- **Leave the whole voice out when one entry is blocked**: the owner would lose the delegate's
  vote on every other entry.

## Consequences

- A plan reads, per carried chain, one revocation and one use flag per link and one domain
  triple per narrowed link, one balance per voting account, and per split term its triple and
  counter ids and one share balance per owner.
- A delegate signs two transactions to vote its own voice and the ones it carries, and pays
  the gas of the second.
- Between the plan and the transaction a chain may become unusable (another delegate votes
  first, an owner stakes the other side); the preflight names the revert and the delegate plans
  again.
- Front-running can take about 1% of a carried vote's shares per earlier deposit on the same
  term; accepted.
