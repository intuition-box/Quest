# 0012 — The voting account and delegation chains

**Status:** Accepted
**Date:** 2026-12-06
**Supersedes:** 0003
**Amends:** 0004 ("Expiry, optional" becomes a default expiry)
**Details:** `spec/plan/quest-delegation.md` "Voting account", "Delegations"; `apps/quest/app/lib/delegation/voting-account.ts`, `account-operation.ts`, `delegations.ts`, `chain-verification.ts`, `revocation.ts`

## Context

A delegate spends the owner's TRUST in the owner's name (ADRs 0001, 0004), so the delegator must
be an account that holds TRUST and deposits with `receiver = wallet`. ADR 0003 also routed every
owner's own vote through that account, by a self-delegation: every voter then needed a deployed,
funded account and a signature before voting, even those who never delegate. The user and
Jérémy decided (v0.1) that only delegation needs it.

`QuestVoteEnforcer` (ADR 0005) checks the call shape, the MultiVault target, the vote methods,
the receiver, deposit-only and the cap itself. No bundler runs on 13579. Jérémy's review of
LiquidFeedback (PR #22) asked for a per-quest opt-out, an override rule between overlapping
delegations, a default expiry, and a rule for relays racing their intermediary.

## Decision

### The voting account is for delegations only

- Each wallet that delegates has one `HybridDeleGator`, owned by the wallet, its address derived
  from the owner alone. It holds only the TRUST the wallet budgets for its delegates.
- The wallet approves it with `approve(votingAccount, 1)`: **DEPOSIT only** (MultiVault v1.1.0
  `ApprovalTypes`: NONE 0, DEPOSIT 1, REDEMPTION 2, BOTH 3). Checked on an anvil fork of 13579
  (vault `0x2Ece`): the account deposits with `receiver = wallet`; its `redeem` for the wallet
  reverts `MultiVault_RedeemerNotApproved` (`0x25d56e62`); the wallet still redeems its own
  shares. Nothing needs more: a delegate only deposits (ADR 0004). An account approved for BOTH
  by step 1 approves again, for DEPOSIT.
- **Owners vote directly** from the wallet, as in Jérémy's app before PR #12. No
  self-delegation is built or stored; chain verification refuses a chain rooted in a delegation
  from the account to its own wallet. The vote page shows no voting-account card.
- **Setup is part of the delegation flow** (services now, UI in step 5): deploy, approve for
  DEPOSIT, fund the budget; a top-up is the same transfer.
- `QuestVoteEnforcer` is unchanged. Its owner path (`redeemer == wallet`) is now unused and
  harmless: no self-delegation exists to reach it. Removing it is a contract change and needs a
  new review.
- Signature-free own votes (a relayer and the voting account) are a possible later opt-in, not
  planned.

### The wallet runs its account by user operation, without a bundler

The account's `execute` and `disableDelegation` are `onlyEntryPoint` or `onlyEntryPointOrSelf`.

- The wallet signs one user operation for the account (EIP-712 `PackedUserOperation` on the
  account's domain, the SDK's `signUserOperation`) at its EntryPoint nonce (key 0), with zero
  fees and fixed gas limits, and sends `EntryPoint.handleOps([op], wallet)` itself as an
  ordinary transaction, paying its gas. The account prefunds nothing.
- Two uses: **revoking** delegations the account gave (a batch `execute` of one
  `disableDelegation` each), and **withdrawing** the budget (an `execute` of a plain transfer to
  the wallet).
- Each call is simulated from the account before signing; the outcome is read from
  `UserOperationEvent.success` and `UserOperationRevertReason`, since the outer transaction
  succeeds even when the account's call reverts.
- A relay is revoked by the carrier's wallet calling `disableDelegation` directly.
- A delegate pays the gas for the voices it carries (ADR 0013).

### Every link carries `QuestVoteEnforcer` and an expiry, nothing else

- The framework is v1.3.0 at its canonical CREATE2 addresses, each checked with `cast code` on
  13579 and 1155. The only standard enforcer the app uses is `TimestampEnforcer`.
- A delegation and a relay carry `QuestVoteEnforcer` first, with `(wallet, domainId,
  capPerQuest)`, and the standard `TimestampEnforcer` second, terms `(after = 0, before =
  expiry)`, valid while `now < before`. No `AllowedTargets`, `AllowedMethods` or `ValueLte`:
  the enforcer is the one place each check lives. Chain verification accepts
  `[QuestVoteEnforcer]` or `[QuestVoteEnforcer, TimestampEnforcer]` on every link.
- A relay keeps the owner's `wallet`; it keeps its parent's domain or narrows the collection to
  one quest, and keeps or lowers the cap. The builder refuses anything wider; the chain would
  refuse it anyway, since every link's caveats run.
- A delegate is never `ANY_DELEGATE`, the zero address, the delegator's own wallet or voting
  account, nor, for a relay, the voice's owner.

### Two types, overlap, default expiry, relays

1. **Two types, both revocable** with `disableDelegation`: a **general** delegation (domain =
   the collection) and a **per-quest** one (domain = one quest). No per-quest opt-out of a
   general delegation: the owner revokes it, or votes and re-splits, since the owner keeps the
   last word (ADR 0004).
2. **Overlapping delegations add up.** A general delegation to Zet and a quest-5 delegation to
   Saulo both cast on quest 5, each within its own cap and once per quest. Each delegation is a
   separate signed budget the enforcer checks on its own; an override would need a registry the
   enforcer reads.
3. **Default expiry**:
   - **general**: three calendar months after signing, same UTC time of day, same day of the
     month or that month's last day (Nov 30 → Feb 28, or 29 in a leap year), so "renew on the
     6th" stays true;
   - **per-quest**: the quest's end (ADR 0010) read from the admin-held schedule; the builder
     refuses a quest that has ended.
   `buildDelegation` and `buildRelay` set it from the signing time and, for one quest, the
   quest's end; a relay follows its own domain. An explicit `expiresAt` replaces the default.
   Re-confirmation is a new delegation with a new salt; the prompt two weeks before a general
   delegation expires is step 5 UI.
4. **Relays race their intermediary, by design.** A sub-delegate who casts first uses the
   delegation on that quest (once per quest, ADR 0004). The window opens three days into the
   quest (ADR 0002), which leaves the intermediary time to vote first.

## Alternatives considered

- **Every vote through the account (ADR 0003)**: one transaction for a delegate's whole vote,
  at the price of an account, a funded balance and a signature for every voter.
- **Approve BOTH**: the account could withdraw the wallet's positions; nothing needs it.
- **A bundler**: none runs on 13579; a service to operate and pay.
- **`AllowedTargets` and `AllowedMethods` beside the enforcer**: defence in depth, at two more
  enforcer calls per link and two more caveats to verify; the enforcer has full coverage and a
  fork suite.
- **Per-quest opt-out flag on chain, or the narrower delegation overriding the broader**: new
  enforcer state for what revocation and the owner's own vote already give; and an owner who
  wants both delegates to vote could not say so.
- **No default expiry**: a voice would stay with an inactive delegate for good. **90 days
  flat**: a renewal date that drifts from the signing day.
- **Relay waits for the intermediary**: ordering state in the enforcer.

## Consequences

- Voters who never delegate never meet the voting account. PR #12's vote path is reverted:
  `StakeDistribution.tsx`, `PendingOperationsPanel.tsx` and the vote route are Jérémy's again.
- Revoking an owner's delegation, or withdrawing the budget, costs two popups: the user
  operation's signature, then `handleOps`.
- A general delegation is re-signed every three months.
- An owner with overlapping delegations may see two delegated votes on one quest, up to the sum
  of the caps, and can withdraw either position at any time.
- Testnet wallets that signed a step 1 self-delegation keep it, unused.
