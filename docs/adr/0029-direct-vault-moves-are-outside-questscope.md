# 0029 - Direct vault moves are outside QuestScope's sight; the app tells the owner where their voice went

**Status:** Accepted
**Date:** 2026-12-05
**Corrects:** 0027 ("in every order of moves" holds only for moves through `QuestScope`)
**Triggered by:** contract-reviewer finding 23; user decision

## Context

ADR 0027 lowers the delegated share count when the owner redeems through `QuestScope`. An owner
who sells shares directly on the MultiVault (the Intuition portal, any tool) and then restakes on
the same term leaves the count unchanged: a delegate holding the voice can then redeem up to the
old count out of the owner's restaked shares. `QuestScope` cannot observe a vault move made
between two of its own calls. The exposure is bounded: phase 2 only, only the voting-lock holder,
at most what delegations deposited on that term, and the TRUST is paid to the owner's wallet
(ADR 0020). A partial on-chain mitigation (a low-water mark of the wallet's shares) costs about
20k gas per move and does not catch this order; a complete one needs positions off the wallet,
which breaks ADR 0001.

## Decision

Accept the gap. ADR 0027's guarantee reads: a delegate never redeems the owner's own shares in
any order of moves made through `QuestScope`; a direct sale then restake on the vault is outside
its sight. The app shows the owner, discreetly, that their voice is delegated, and once a
delegate has voted it, where the voice was placed and by whom. Nothing is unwound automatically:
the per-quest counters and locks reset only for the next quest, after deliberation ends; every
position stays on the owner's wallet, free to keep or to withdraw.

## Alternatives considered

- **Low-water mark of the wallet's shares** - one more slot per term and ~20k gas per move;
  misses a sale offset by an equal restake, the exact case.
- **Delegated deposits on a separate receiver or curve** - positions would leave the wallet
  (ADR 0001) or the gap would only narrow.

## Consequences

**Positive:**
- No contract cost; the owner sees what was done with their voice.

**Negative:**
- An owner who trades the same entry directly on the vault while a delegate holds their voice
  can hand that delegate room over their own new shares, within the bound above.

## References

- Spec: `spec-liquid-voting.md` ch. 5.3, 5.5
- Related ADR: 0001, 0020, 0025, 0027
