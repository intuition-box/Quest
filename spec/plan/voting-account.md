# The voting account

Status: plan, decided 2026-12-06, built (step 5); testnet check pending. Part of [quest-delegation.md](quest-delegation.md);
decisions in ADRs 0012, 0015. Owner of the UI: Maxime.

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

1. The wallet opens the profile page and has no voting account yet.
2. The app shows the address the account will have, what it is for (deposit in your name for
   your delegates, never withdraw), and the budget to put in.
3. Transactions, in order: deploy, `approve(va, 1)`, fund. Each is one wallet popup.
4. The page then shows the account's balance, the casts it covers, "Top up" and "Withdraw".

## Budget

- The amount is free: the wallet types what it puts in. No packs, and no estimate from a rhythm
  of quests: what delegates vote on will grow beyond quests, so no cadence holds.
- Funding is mandatory: a delegation can be signed only once the account holds a budget.
- The page shows the balance and how many casts it covers at the current total per quest
  (balance ÷ total per quest), which needs no rhythm.
- MetaMask auto-refill is [`auto-refill.md`](../brainstorm/auto-refill.md).
- When the balance cannot cover a cast, the delegate's planner skips that voice (`empty-balance`).

## Decided (2026-12-06)

1. Funding before the first delegation is mandatory.
2. Free amount only, no packs, no rhythm-based suggestion.
3. Creation is one card with a 3-step stepper (deploy, `approve(va, 1)`, fund), each step with its
   button and state (done, pending, failed with its cause); a reload resumes at the current step
   (`setupStep`).
   It reuses step 1's `VotingAccountSetup.tsx` (on dev, PR #12; removed from the vote page by
   ADR 0012): drop its "Sign your voting permission" step, change the approval text to deposits
   only (never withdraw), keep its amount form for funding and top-up, and move the card to
   the profile page.
4. Low-balance alert when the balance covers fewer than 3 casts at the current total per quest,
   on the profile page and as a badge in the header, reusing the stepper's existing
   low-balance display (`LOW_BALANCE` in step 1's code).
