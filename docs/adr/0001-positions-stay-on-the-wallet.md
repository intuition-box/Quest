# 0001 - Positions stay on the wallet; TRUST sits in a voting account

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decisions during the design grilling (Q18, Q21, Q27)

## Context

A delegate must be able to spend part of a voter's TRUST on the voter's behalf, and the vote
must stay attached to the voter's identity: membership claims, `standings.ts` and every later
reputation claim key on the wallet address. The Delegation Framework executes a redemption on
the root delegator through `executeFromExecutor` (`DelegationManager.sol`, v1.3.0), which needs
code at that address: a plain EOA's native TRUST cannot be moved by a delegate.

## Decision

Each wallet owns a `HybridDeleGator` voting account. The wallet funds it with TRUST (at least
1 TRUST at onboarding) and calls `MultiVault.approve(votingAccount, BOTH)` (v1.1.0 approvals).
The voting account deposits and redeems with `receiver = wallet`, so every share lands on the
wallet. The identity of a voice is the wallet; the actor is a voting account.

## Alternatives considered

- **Positions on the voting account** - no approval needed, but the vote belongs to an address
  no claim names, and every reader would need a mapping back to the wallet.
- **EIP-7702 on the wallet** - the TRUST could stay in the EOA, but not every wallet supports
  it; rejected by the user.
- **Wrapped TRUST pulled from the EOA** - rejected by the user ("pas de wTRUST, jamais").

## Consequences

**Positive:**
- Any EOA wallet works, with no upgrade.
- `standings.ts`, the membership query and Intuition tools read delegated votes as ordinary
  positions of the wallet.

**Negative:**
- Onboarding costs an approval transaction and a funding transfer.
- Who cast a voice is not visible in positions; it lives in `RedeemedDelegation` events.

**Neutral (worth knowing):**
- The wallet can sell its shares directly on the MultiVault at any time; ADR 0005 decides how
  the script treats that.

## References

- Spec: `spec-liquid-voting.md` ch. 5.1
- Related ADR: 0002
