# 0101 — The agent delegation account is a smart account the wallet owns alone

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `packages/core/src/delegation/agent-account.ts`, `agent-account.fork.test.ts`;
`framework.ts`
**Follows:** 0012 (the voting account), 0032 (the delegation account)

## Context

A member wants their own agent to act as their wallet on Intuition, inside limits. The agent
skill already lets a wallet upgraded with EIP-7702 sign scoped delegations to an agent key, in a
terminal. Changing a limit then means the terminal again. The user wants the limits set in the
profile. Three shapes were compared in `spec/brainstorm/agent-account.html`; the user chose the
one that needs no contract of ours ("A3a"), and set aside the one that needed a custom account.

## Decision

- Each wallet has one **agent delegation account**: a `HybridDeleGator` of the MetaMask Delegation Framework
  1.3.0, owned by the wallet, with no passkey, at a constant salt
  (`keccak256("quest.agent-delegation-account.v1")`). Its address follows from the wallet alone;
  the app and the skill derive the same one.
- The agent delegation account holds nothing and sends nothing by itself. Its two uses: it is the delegate
  of the wallet's ceilings, and the delegator of the agent links (ADR 0102).
- It is deployed by one wallet transaction, the first time the member signs limits.
- The profile refuses an agent delegation account whose owner is not the wallet or that has a passkey.

## Alternatives considered

- **A `MultiSigDeleGator`, as the delegation account**: refused by the contract. It rejects a
  signer that has code, and a wallet upgraded with EIP-7702 has code. Proven on a fork of 13579.
- **Reuse the voting account** (same contract, same owner): it holds the delegation budget and
  the manager link; a mistake in one use would reach the other.
- **A custom account whose browser key can only issue and revoke** ("A3b"): needs a contract of
  ours under every member's main wallet. Set aside by the user.

## Consequences

- A wallet upgraded with EIP-7702 has code. It can no longer be added as a signer of a **new**
  delegation account (the multisig refuses it). An account that exists is not affected. The first
  setup and the move to a new delegation account must be looked at before agents are offered to
  wallets that have not set up Quest, and before mainnet.
- Disabling an agent link is a user operation of the agent delegation account, signed by the wallet and sent
  by the wallet through the EntryPoint.
