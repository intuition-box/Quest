# 0030 - Voice delegations name the recipient's wallet; carrying a voice needs no signature

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0022
**Triggered by:** user question ("B n'a jamais besoin de signer ?"), checked in `DelegationManager.sol` v1.3.0

## Context

ADR 0022 made each carrier sign one self-delegation leaf per carried voice, because voice
delegations went voting account to voting account and only a wallet can send
`redeemDelegations` (a voting account moves only through the EntryPoint, and no bundler runs
on 13579). The user asked why a carrier must sign to use a delegation it was given.

`DelegationManager.sol` v1.3.0: the leaf's delegate must be `msg.sender` (l. 156); an EOA
delegator is checked by ECDSA (l. 164-170); links chain by delegator == next delegate
(l. 196-198); `disableDelegation` needs `msg.sender == delegator` (l. 54).

## Decision

A voice delegation's delegate is the recipient's wallet. The owner's voting account signs
`A → B wallet`; B's wallet redeems `[A → B]` directly. A relay is signed by the carrier's wallet:
`B wallet → C wallet`, the parent's hash as `authority`. Executions still run on the root
voting account and deposit to the root wallet; every link carries the ch. 5.3 caveats with the
voice owner's wallet in its `QuestScope` terms. Self-delegations (voting account to own wallet)
are unchanged. No leaves.

## Alternatives considered

- **Per-voice leaves (ADR 0022)** - one signature per received voice.
- **The carrier's voting account redeems** - it would need a user operation per vote sent by the
  wallet through `EntryPoint.handleOps`; heavier, rejected for votes in ADR 0002.

## Consequences

**Positive:**
- Receiving a voice needs no action; voting with it is the same one transaction.
- A delegate is identified by its wallet, as every identity in Quest (ADR 0001).
- A carrier revokes its relays with a plain transaction from its wallet.

**Negative:**
- Revoking the owner's own voice delegation still needs its voting account to call
  `disableDelegation`: a user operation the wallet sends to `EntryPoint.handleOps`.
- `QuestScope` is unchanged; its fork tests that build leaves stay valid but describe a path the
  app no longer uses.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.3
- Rule: `.claude/rules/metamask-delegation.md` (local) updated
- Related ADR: 0001, 0002, 0021, 0022
