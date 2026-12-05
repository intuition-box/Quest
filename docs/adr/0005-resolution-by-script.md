# 0005 - Results are computed by an open script from system movements

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** user decisions (Q38, Q44, deliberation answers)

## Context

Votes are MultiVault positions on the voters' wallets. A wallet can sell its shares directly
on the MultiVault, outside `QuestScope`, which would let an owner undo a vote a delegate holds
the lock on (ADR 0003).

## Decision

`apps/quest/scripts/resolve-quest.ts`, open source and sharing its logic with `standings.ts`,
reads the community signal (every voice, members and participants) at the block ending phase 2,
and the result (jury voices) at the block ending phase 3. It counts only movements made through
the system, reconstructed from `RedeemedDelegation` and MultiVault events; a direct sale
returns TRUST to the wallet without changing its voice. The top 3 share the reward pro rata.
The jury is a list of wallets in the app configuration until membership is defined.

## Alternatives considered

- **Read balances when the script runs** - later sales would change the result.
- **A direct sale cancels the voice** - punishes a wallet for recovering its own TRUST.
- **Accept the hole** - the lock would be meaningless.

## Consequences

**Positive:**
- The result is fixed at known blocks and anyone can recompute it.
- Users may redeem their shares right after the session.

**Negative:**
- The script rebuilds voices from events instead of reading balances: more code, more tests.
- Reading state at a past block needs an archive RPC or an indexer query by block (to check).

## References

- Spec: `spec-liquid-voting.md` ch. 5.7
- Related ADR: 0003, 0004
