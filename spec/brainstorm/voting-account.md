# The voting account

Status: brainstorm. Part of [`plan/quest-delegation.md`](../plan/quest-delegation.md); decisions
in ADR 0012. Owner of the UI: Maxime.

## Goal

A wallet that wants to delegate gets a voting account (a `HybridDeleGator` it owns), approves it
for deposits only and funds it with a delegation budget. Nothing else uses the account: the
wallet's own votes go directly from the wallet, unchanged.

## What exists

| Piece | Where |
| --- | --- |
| Derive the account address (counterfactual) | `lib/delegation/voting-account.ts` `deriveVotingAccount` |
| Deploy, approve `approve(va, 1)`, fund | `buildDeployCall`, `buildApproveCall`, `buildFundCall` |
| Which step a wallet is at | `setupStep` |
| Withdraw the budget back to the wallet (user op, no bundler) | `buildWithdrawBudgetUserOp` |

## Flow

1. The wallet opens "Manage my delegations" and has no voting account yet.
2. The app shows the address the account will have, what it is for (deposit in your name for
   your delegates, never withdraw), and the budget to put in.
3. Transactions, in order: deploy, `approve(va, 1)`, fund. Each is one wallet popup.
4. The page then shows the account's balance, the budget's runway, "Top up" and "Withdraw".

## Budget

- Suggested amount = sum of the caps of the chosen delegates × expected quests in the period
  (see [manage-delegations.md](manage-delegations.md)).
- Wallets other than MetaMask fund in one go, by pack: 1 month, 1 year (example: 1000 TRUST for a
  year rather than 100 a month). MetaMask auto-refill is [`auto-refill.md`](auto-refill.md).
- When the balance cannot cover a vote, the delegate's planner skips that voice; the owner sees
  it in the history.

## Open points [DRAFT - input wanted]

1. Is funding mandatory before the first delegation is signed, or only suggested?
2. Pack sizes and labels (1 month, 3 months, 1 year?) and how "a month" is estimated (quests per
   week from the schedule, or a fixed figure).
3. Runway warning threshold (e.g. under 2 weeks) and where it shows (header badge, page only).
4. Are the three setup transactions shown as one stepper, or one card per step?
