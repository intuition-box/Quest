# 0022 - A wallet signs one self-delegation leaf per voice it carries

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** spec gap found by the QuestScope task; user decision

## Context

Spec ch. 5.2 gave each wallet one self-delegation, closing every chain it redeems. `QuestScope`
terms carry the voice owner's wallet (ADR 0016): a deposit must credit the wallet named in the
terms of every link. The leaf of A's chain redeemed by C is a delegation from C's voting account
to C's wallet; if its terms name C, A's deposits (receiver = A) fail it.

## Decision

A wallet holds one self-delegation per voice: its own, signed at onboarding with its own wallet
in the terms, and one leaf per carried voice, signed when that voice reaches it, with the voice
owner's wallet in the terms and the parent delegation's hash as `authority`. Leaves carry no
spending cap (ADR 0021); the cap of the voice delegation above them bounds the spending.

## Alternatives considered

- **One self-delegation, `QuestScope` reading the root's wallet** - the caveat sees only its own
  link's delegator, not the chain's root; it would need the root passed in untrusted `args`.
- **No `QuestScope` on the self-delegation** - the wallet's own voice would escape the scope.

## Consequences

**Positive:**
- No contract change; every link checks its own terms.

**Negative:**
- One more EIP-712 signature each time a voice reaches a wallet, and one more stored delegation.
- Revoking an upstream delegation kills the leaf's chain with it (the leaf points at its hash).

## References

- Spec: `spec-liquid-voting.md` ch. 5.2
- Related ADR: 0002, 0016, 0021
