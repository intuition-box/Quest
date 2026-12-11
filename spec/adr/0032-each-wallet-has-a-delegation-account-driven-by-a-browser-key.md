# 0032 — Each wallet has a delegation account, driven by a browser key

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Supersedes:** 0028 (the browser key signs for the voting account)
**Amends:** 0012 (delegations start from the delegation account, name the delegate's delegation account), 0027 (the publisher also writes the account links)
**Details:** `spec/plan/delegation-account.md`

## Context

The user and Jeremie's brief of 2026-12-08 asks for delegation with as few wallet popups as
possible, for chains such as five voices handed to a delegate who passes them on. PR #27 removed
the popups on the owner's side by registering a browser P-256 key on the voting account (ADR
0028). The review of #27 found that key to be a full signer of the voting account: it can change
the owner, add keys, upgrade, and deposit outside `QuestVoteEnforcer`. The brief keeps the funds
on the voting account and gives delegations to a separate account that has no power over them.

## Decision

- **A delegation account per wallet.** A `MultiSigDeleGator` with threshold 1, deployed through
  the SimpleFactory with a fixed salt and `[wallet]` as initial signers, so its address follows
  from the wallet and is known before its owner onboards. It holds no funds and has no power over
  the voting account.
- **A browser key signs for it.** A random secp256k1 key generated in the browser, added as a DA
  signer by the wallet (`addSigner`). It signs delegations, relays, revocations and votes alone. It
  is also an EOA with a small TRUST float: it submits the DA's user operations to the EntryPoint
  itself and pays their gas. No server sends anything for the DA.
- **The wallet stays a signer**, for recovery: it adds the key of a new browser, replaces a lost
  key and removes a copied one. Without it a lost key would lose the DA, whose fixed address holds
  every voice others gave it.
- **One key per browser.** Clearing the site's data loses the key; the wallet adds a new one.
- **Delegations name the delegate's delegation account**, not its wallet, so a delegate relays
  and revokes the voices it carries with no popup.
- **The account links are published.** Two new predicate atoms, `has voting account` and
  `has delegation manager`, chosen by the user; the publisher writes
  `(wallet, has voting account, VA)` and `(wallet, has delegation manager, DA)` at setup.

## Alternatives considered

- **The P-256 key of #27 on the voting account** (ADR 0028): a full signer of the account that
  holds the budget.
- **The P-256 key on a `HybridDeleGator` delegation account**: the key cannot send a transaction
  (the chain takes secp256k1 only), so a server would submit its operations.
- **A server relayer or the Quest publisher submitting the DA's operations**: another server role
  to fund and protect; the publisher stays an Intuition publisher.
- **A plain EOA as delegation account**: its address does not follow from the wallet, so nobody
  can delegate to a wallet before it onboards.
- **A key derived from a wallet signature**: the same key on every device, but rotating it after a
  leak needs a versioned message; a random key per browser is simpler.
- **An embedded wallet provider** (MetaMask Embedded Wallets): cross-device by social login, at
  the cost of a provider and a second login.

## Consequences

- The key is exportable by a script running in the page. What a copied key can do: sign
  delegations and votes with the owner's voice within the manager link's limits, and spend its
  float. It cannot move TRUST: every deposit lands on the wallet, which withdraws it. "Revoke
  everything" and removing the key stop it.
- The browser key code of #27 (P-256, `addKey` on the voting account) is replaced; its step list,
  save panel and publisher stay.
- Each signer of a delegation is a DA, so the app, the publisher and the resolution script map DAs
  to wallets.
