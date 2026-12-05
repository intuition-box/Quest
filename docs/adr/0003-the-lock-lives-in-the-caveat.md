# 0003 - A voice belongs to its first voter, locked in QuestScope; no Governor

**Status:** Proposed (accepted by the user; Jérémy to confirm the Governor removal)
**Date:** 2026-12-05
**Triggered by:** user decisions (Q40, Q41, Q42 bis, Q43, Q26 ter)

## Context

A voice cannot count twice: every deposit lands on the owner's wallet (ADR 0001), and the
script counts one voice per wallet. What remains is who decides a voice's split when the owner
and a delegate, or two delegates, both try. The 2026-12-04 meeting assigned double-vote
prevention to an OpenZeppelin Governor. `GovernorCountingSimple` reverts
`GovernorAlreadyCastVote` on a second vote, so a split could never be edited, and the Governor
only sees the executing voting account, never who redeemed.

## Decision

For each quest, a voice belongs to the first account that uses it (the owner or any delegate
in a chain to it). Only that account may change the split until the voting phases end. The
`QuestScope` caveat stores the lock per `(DelegationManager, quest, wallet)`, keyed by
`msg.sender` like the framework's stateful enforcers. The lock is never released during the
quest. Revocation stays native: before anyone voted a voice, revoking frees it (A revoking
A to B removes A's voice from C's chains and leaves B's); after, the holder's chain is dead and
the lock blocks everyone else, so the voice is frozen until the quest ends. The lock resets
with each quest. The Governor is removed.

## Alternatives considered

- **OpenZeppelin Governor** - blocks split edits and cannot see the redeemer.
- **A separate registry contract** - the same behaviour as the caveat, one more contract.
- **Script-only resolution** - no contract state, but a second voter's TRUST mixes into the
  owner's positions and the script must untangle it deposit by deposit.
- **Last vote wins / the owner always wins** - considered; the user chose first-come with
  exclusive editing.

## Consequences

**Positive:**
- One contract fewer; the rule is enforced on chain.
- The split stays editable by its holder.

**Negative:**
- `QuestScope` holds state: one cold storage write on first use, and transaction order
  decides the holder.
- A delegate who votes first keeps the voice for the quest, even against the owner's wish.
- A bug fix means a new caveat and re-signed delegations; locks reset each quest, so the
  switch happens between quests.

## References

- Spec: `spec-liquid-voting.md` ch. 5.5
- Related ADR: 0001, 0004
