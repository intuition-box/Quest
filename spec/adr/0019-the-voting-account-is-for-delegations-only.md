# 0019 — The voting account is for delegations only

**Status:** Accepted
**Date:** 2026-12-06
**Supersedes:** 0003
**Amends:** 0006, 0013, 0014, 0017 (see "What this amends")
**Details:** `spec/plan/quest-delegation.md` "Voting account", "The delegate's vote in the app"; `apps/quest/app/lib/delegation/voting-account.ts`, `account-operation.ts`, `vote.ts`, `delegate-vote.ts`

## Context

ADR 0003 had every wallet vote through its voting account: an approval for BOTH, a signed
self-delegation, and every quest vote a `redeemDelegations` (PR #12). Every voter then needed a
deployment, a funded account and a signature before casting a vote, including the many who never
delegate. The user and Jérémy decided (v0.1) that only delegation needs the account.

## Decision

- The voting account (`HybridDeleGator`, owned by the wallet, address derived from it) exists
  **for delegations only**. It holds only the TRUST the wallet budgets for its delegates.
- The wallet approves it with `approve(votingAccount, 1)`: **DEPOSIT only** (MultiVault v1.1.0
  `ApprovalTypes`: NONE 0, DEPOSIT 1, REDEMPTION 2, BOTH 3). Checked on an anvil fork of 13579
  (vault `0x2Ece`): the account deposits with `receiver = wallet`; its `redeem` with
  `receiver = wallet` reverts `MultiVault_RedeemerNotApproved` (`0x25d56e62`); the wallet still
  redeems its own shares. An account approved for BOTH by step 1 approves again, for DEPOSIT.
- **Owners vote directly** from the wallet, as in Jérémy's app before PR #12. No
  self-delegation is built or stored. The vote page shows no voting-account card.
- **Setup is part of the delegation flow** (service level now, UI in step 5): deploy, approve
  for DEPOSIT, fund the budget; a top-up is the same transfer. The budget comes back to the
  wallet by the account's own user operation (an `execute` of a plain transfer), signed and sent
  by the wallet through `EntryPoint.handleOps` as in ADR 0015; nothing new beyond that pattern.
- **A delegate's vote is two transactions**: its own vote, direct from its wallet; then one
  `redeemDelegations` for the voices it carries, planned after its own vote lands. The delegate
  pays the gas for the voices it carries. The counter-stake rule (ADR 0017) applies to carried
  voices only; the direct path is Jérémy's, unchanged.
- `QuestVoteEnforcer` (merged) is unchanged. Its owner path (`redeemer == wallet`) is now unused
  and harmless: the account cannot redeem for the wallet, and no self-delegation exists to reach
  it. Removing that path later is a contract change and needs a new review.
- Signature-free own votes (a relayer and the voting account) are a possible later opt-in, not
  planned; nothing here depends on it.

## What this amends

ADRs 0013, 0014 and 0017 are accepted and stay as written; these clauses are read as follows.

- **0006**: "in the same transaction" covers the carried voices only; the delegate's own vote is
  a direct transaction before them. Every usable carried delegation is still voted, with the
  delegate's split, scaled to its cap and balance.
- **0013**: every clause on the self-delegation (its Quest form, the step 1 builder and
  `selfDelegationFits`, wallets signing it again) is void: no self-delegation is built. A
  delegation and a relay still carry `QuestVoteEnforcer` and the optional `TimestampEnforcer`.
- **0014**: the plan holds the carried voices only. `own-voice` still reports a chain rooted at
  the delegate's own wallet; `no-split` applies when the delegate's split is empty. The
  delegate's own withdrawals and deposits leave the order: the carried votes are planned after
  the delegate's own vote has landed, so their slippage floors start from the chain state it
  leaves, then account for the carried deposits before them in the call.
- **0017**: the check on the **delegate's own voice** is void; the direct path is Jérémy's,
  where the vault's own `MultiVault_HasCounterStake` revert applies. The drop of a carried
  owner's deposit on the side opposite its position, and `holds-other-side`, stand.

## Alternatives considered

- **Keep ADR 0003**: one transaction for a delegate's whole vote, at the price of a voting
  account, a funded balance and a signature for every voter.
- **Approve BOTH**: the account could also withdraw the wallet's positions; nothing needs it,
  since a delegate only deposits (ADR 0004) and the owner withdraws from the wallet.

## Consequences

- Voters who never delegate never meet the voting account.
- Step 1's vote path is reverted: `StakeDistribution.tsx`, `PendingOperationsPanel.tsx` and
  `routes/app+/quest+/$id+/vote.tsx` are Jérémy's pre-PR #12 files again;
  `VotingAccountSetup.tsx`, `useVotingAccount.ts`, the self-delegation and its storage are gone.
- A delegate signs two transactions to vote its own voice and the ones it carries.
- Testnet wallets that signed a step 1 self-delegation keep it, unused; their accounts approved
  for BOTH are asked to approve again before they delegate.
