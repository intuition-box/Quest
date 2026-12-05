# 0042 - A delegate casts a voice only if nothing was deposited on it for the quest

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0003 (the lock), 0023; the lock and lock-stage parts of 0017
**Triggered by:** call with Jérémy, 2026-12-05 ("the enforcer lets a delegation run only if no
deposit was made yet"); scope confirmed by the user

## Context

ADR 0003 gave each voice, per quest, to the first account that used it (the lock), and ADR 0023
reset that lock for a deliberation phase. With delegates limited to deposits (ADR 0041) and the
owner always master, what must still be prevented is a voice being cast twice by delegates, or a
delegate overriding a vote the owner already made.

## Decision

`QuestScope` keeps one flag per `(DelegationManager, quest, wallet)`: "a deposit went through the
system". Any deposit executed through a delegation carrying `QuestScope` sets it: the owner's,
through the self-delegation, or a delegate's. A delegated execution (redeemer other than the
voice owner's wallet) is refused when the flag is set. The owner's self-delegation is never
refused by the flag. Redemptions do not clear it. One delegated cast is one execution
(`deposit` or `depositBatch`), so a delegate sets the whole split in one go.

## Alternatives considered

- **The first-user lock (ADR 0003)** - the first delegate would hold the voice against the
  owner; contradicts "the owner stays master".
- **No state, check positions on the wallet** - the owner may hold positions bought outside the
  app; the caveat cannot tell a vote from an unrelated position.

## Consequences

**Positive:**
- One bool per voice and quest; no lock stages, no holder.
- A voice is cast by a delegate at most once per quest, and never over an owner who voted.

**Negative:**
- A delegate's cast is final: a second delegate (or the same one) is refused even if the owner
  withdrew everything afterwards.
- Deposits made directly on the MultiVault, outside the system, do not set the flag (ADR 0029).

**Neutral (worth knowing):**
- Transaction order still decides which delegate casts when several carry the same voice.

## References

- Spec: `spec-liquid-voting.md` ch. 5.5
- Related ADR: 0003, 0017, 0023, 0029, 0041
