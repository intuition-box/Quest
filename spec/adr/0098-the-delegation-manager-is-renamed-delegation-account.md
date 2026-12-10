# 0098 — The delegation manager is renamed "delegation account"

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** the whole repository outside `contracts/`
**Amends:** 0032 and every record after it that names the account

## Context

Each wallet has a multisig (`MultiSigDeleGator`, threshold 1) that signs its delegations and
relays and casts its votes under a link from its voting account. ADR 0032 called it the
"delegation manager" (DM).

The MetaMask Delegation Framework has a contract called `DelegationManager`: the one that redeems
and disables delegations. The two are different things with the same name. The code used the type
`DelegationManager` for ours and wrote "the DelegationManager" for the framework's, sometimes in
the same file. The user found it confusing for readers and for AI agents working from the code or
the published data.

## Decision

- Ours is the **delegation account** (DA), next to the voting account (VA), the browser account
  and the agent account. `DelegationManager` now only ever means the framework's contract.
- "Signer" was set aside: the signers are the wallet and the browser keys; this is the account
  they sign for.
- Renamed everywhere outside `contracts/`: the words in the app, the comments, the plans and every
  ADR (titles and file names included); the type `DelegationAccount` and
  `deriveDelegationAccount`; the files `delegation-account*.ts` and
  `spec/plan/delegation-account*.md`; the abbreviation DM, now DA.
- Past ADRs are rewritten with the new name, so a search finds one term. This record is where the
  old name is kept.

## What keeps the old name, and why

| What | Why |
|---|---|
| The salt `quest.delegation-manager.v<n>` (ADR 0036) | The account's address is derived from it: a new salt is a new account for every wallet |
| The predicate `has delegation manager` on Intuition, and `hasDelegationManagerId` that names it (ADR 0053) | It is an atom already on chain, with links published under it |
| The `"manager-link"` kind of a publication, and the keys the browser stores under | Already written to IPFS and to browsers |
| `contracts/` (sources, tests, security review) | Deployed and reviewed as they are; nearly every mention there is the framework's contract |
| "Manager link", and the short names `manager`, `ManagerKey`, `manager-recovery.ts`… | Not decided yet: the link needs a name of its own first |

## Alternatives considered

- **Signing account**, **delegation signer**: name the signers, not the account.
- **Voting multisig**: says what it is, not what it is for, and reads like the voting account.
- **Rename the user-facing words only**: the code and the records would keep the collision that
  misleads agents.

## Consequences

- A new predicate `has delegation account` would need a new atom and every link published again:
  not done here.
- Until the link is renamed, "manager link" is the one place the old word is still read.
