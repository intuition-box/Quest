# 0065 — Two more setup savers: the key deploys the voting account, one transfer funds budget and float

**Status:** Accepted (user, 2026-12-08, to test on 13579)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/account-setup.ts`; ADRs 0042, 0045, 0056

## Context

With both savers of ADR 0045 on (ADR 0056), a fresh wallet's setup opens 6 wallet popups: deploy
the voting account, approve DEPOSIT, fund the budget, send the key's float (four transactions),
then sign `addSigner` and the manager link (two signatures). Two of those transactions need not
come from the wallet:

- `SimpleFactory.deploy(bytes,bytes32)` has no caller check (delegation-framework v1.3.0,
  `src/utils/SimpleFactory.sol`): the CREATE2 address depends on the factory, the salt and the
  initcode, not on the sender. Any account can deploy the wallet's `HybridDeleGator`, with the
  wallet as owner, at the address the app derives.
- The budget and the float both leave the wallet as plain TRUST transfers.

## Decision

Two new options of `planSetup`, each off by default until the setup passes on 13579 with a
fresh wallet:

1. **`keyDeploysVotingAccount`**: once the key holds its float, the key sends the SimpleFactory
   call that deploys the voting account (same initcode and salt, owner the wallet).
2. **`oneTransfer`**: the wallet sends the budget plus the float to the key in one transaction;
   the key then forwards the budget to the voting account.

With both on, and both savers of ADR 0045, a fresh wallet's sequence is: create the key; send the
float and budget (wallet transaction); deploy the voting account (key); forward the budget (key);
approve DEPOSIT (wallet transaction, the receiver approves its sender); sign `addSigner` (wallet
signature); the key submits it; sign the manager link (wallet signature). Four popups.

When either option is on, the key is created and paid before the voting account steps, so the
float is sent once, at the start.

**How the plan knows the budget is on the key.** The chain shows only the key's balance. With
`oneTransfer`, the plan reads an empty voting account and a key balance above the typed budget as
"the budget is held by the key" and plans `forward-budget`; an empty key plans
`send-float-and-budget`; a key holding less than the budget plans the wallet's `fund-budget`
transfer, as before. A forward that fails leaves this state unchanged, so the next plan shows the
forward again: the budget never leaves the user's key and voting account, and no step loses it.

## Alternatives considered

- **Keep the 6-popup sequence** (ADR 0056).
- **Remember the pending forward in the key store** instead of comparing balances: one more
  piece of browser state to keep in step with the chain, for a case the balances already show.

## Consequences

- The budget sits on the browser key between the transfer and the forward, a few seconds: a key
  copied in that window could take it (the user accepted this tradeoff on 2026-12-08).
- The key pays the gas of the voting account's deployment and of the forward from its float.
- `planSetup` takes the typed amounts when `oneTransfer` is on.
- `DEFAULT_SETUP_OPTIONS` turns both on only after a fresh wallet completes the setup on 13579,
  the popups counted and the voting account's owner read on chain.
