# 0003 — Each wallet votes through its own voting account

**Status:** Accepted
**Date:** 2026-12-06
**Amends:** 0001 ("a smart account or an EIP-7702 upgraded wallet" becomes a wallet-owned HybridDeleGator)
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0001 has delegates spend the delegator's TRUST from a smart account, with the shares going
to the delegator. A plain EOA cannot be spent by a delegate: the framework executes on the
delegator's account code. Votes, membership and standings all key on the wallet.

## Decision

- At first login the app derives a `HybridDeleGator` owned by the wallet (Smart Accounts Kit
  0.3.0): the **voting account**. The wallet deploys and funds it.
- The wallet approves it on the MultiVault, `approve(votingAccount, BOTH)`. Every deposit and
  redemption it makes has `receiver = wallet`: positions stay on the wallet, and a redemption
  pays the wallet.
- The voting account signs one **self-delegation** to its wallet: deposit and redeem, no cap,
  no time limit, `QuestVoteEnforcer` for the entry checks. The wallet votes by calling
  `redeemDelegations` itself: one popup per quest, no bundler, no extra key.
- Voting on a quest requires a ready voting account; the app leads a wallet without one through
  the setup first.
- Development runs on the indexed testnet vault `0x2Ece…AB91`; production on mainnet `0x6E35…Fe7e`.

## Alternatives considered

- **EIP-7702 on the wallet**: the TRUST stays in the EOA, but not every wallet supports it.
- **Positions on the smart account**: no approval needed, but the vote would belong to an
  address no claim names.
- **A second signer key in the browser, or a session key**: no popup, but one more secret; a
  session delegation can be added later without contract changes.

## Consequences

- Onboarding costs a deployment, a funding transfer, an approval and a signature.
- The voting account must hold TRUST; the app warns when its balance runs low.
