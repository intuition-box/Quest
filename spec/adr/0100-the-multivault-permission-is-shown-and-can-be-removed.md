# 0100 — The MultiVault permission is shown with the voting account, and can be removed

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `apps/web/src/profile/multivault-permission.tsx`, `control-dashboard.tsx`,
`control-band.tsx`; `packages/core/src/delegation/voting-account.ts` (`buildApproveCall`);
`apps/web/src/delegation/use-account-setup.ts` (`setDepositApproval`)
**Follows:** 0012 (the voting account is approved for deposits only), 0097 (the control band)

## Context

The wallet approves its voting account on the MultiVault for deposits only (ADR 0012). The setup
sends that approval; nothing in the profile showed it, and nothing let the wallet take it back.
The user asked for a small MultiVault card next to the control text when the voting account is
pointed at, with a "Manage" offering two choices: remove the permission, or rotate to a new voting
account.

## Decision

- Pointing at the voting account shows a small card in the control band: "MultiVault", "Deposit
  only", and that the wallet lets the voting account deposit for it, never withdraw. It shows "No
  permission" in amber when the approval was taken back.
- "Manage" on the card opens the permission's settings: who gives it, to whom, what it is, and
  **Remove permission** (one wallet transaction, `approve(votingAccount, NONE)`). Once removed, the
  same place offers **Allow deposits**. The voting account's own settings link to it, so it is
  reachable without a pointer.
- With the approval removed, the voting account's card says its deposits are refused, in amber.
- The band keeps its subject for 250 ms after the pointer leaves a card, and while the pointer is
  on the band: the card's "Manage" can be reached.
- **No rotation** (user, 2026-12-10). The vote contract computes one voting account per wallet
  from the wallet's address (`votingAccountOf`, constant salt) and refuses a manager link from any
  other; a second one needs a new contract. It is also not needed: the voting account has one
  owner, the wallet, and a new account owned by the same wallet protects nothing more.

## Alternatives considered

- **Show rotation as unavailable, with the reason**: a choice that cannot be made is noise.
- **Always show the MultiVault card**: it concerns the voting account only; the band has no room
  for it next to the other subjects.

## Consequences

- Removing the permission stops every delegated vote and the browser's own popup-free vote until
  it is given back. The budget and the signed delegations are untouched.
- The setup panel also offers the approval again, as its "approve" step, when it is missing.
