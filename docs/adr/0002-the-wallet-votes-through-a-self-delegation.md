# 0002 - The wallet votes by redeeming a delegation to itself

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decision (Q36): the browser-key signer was rejected as "alambiqué et pas sécurisé"

## Context

The voting account holds the TRUST (ADR 0001), so the wallet's own vote must execute on it.
`DeleGatorCore.execute` is `onlyEntryPoint`, and no public bundler runs on chain 13579.

## Decision

At onboarding the voting account signs one delegation to its own wallet, with the same caveats
as any voice delegation. The wallet votes by calling `DelegationManager.redeemDelegations`
itself, one chain per voice it carries, every chain ending with its self-delegation. A whole
split, and every voice carried, moves in one transaction: one wallet popup per quest and per
change. Each wallet pays its own gas.

## Alternatives considered

- **A browser-generated P-256 key as second signer** - no popup, but one more secret readable
  by scripts and extensions; rejected by the user.
- **A session delegation to a temporary key** - no popup during a session, risk bounded by the
  caveats; kept as a later addition, it needs no contract change.
- **An Intuition.box executor** - no popup and no gas for users, but Intuition.box could vote
  within the caveats; not wanted for a jury vote.
- **Self-bundled user operations** (Liquid-Voting ADR 0010) - works, but needs a user
  operation per vote for no gain over a direct redemption.

## Consequences

**Positive:**
- No custom key, no bundler, no paymaster.
- The wallet's own vote passes the same caveats as a delegate's: one path to secure and test.

**Negative:**
- One popup per quest per change of split.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2
- Related ADR: 0001, 0003
