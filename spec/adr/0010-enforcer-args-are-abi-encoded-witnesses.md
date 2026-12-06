# 0010 — `QuestVoteEnforcer` args: one ABI-encoded struct, timestamps as bounded decimal text

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0005 lists the redeemer's args (the quest id, the entry behind each term id, the timestamp
atom data and the admin of each schedule triple) without an encoding. ADR 0002 makes the
timestamp atom's data a unix time as text. The args are untrusted: every value must be checked
on chain before use.

## Decision

- **Encoding.** `args = abi.encode(Args)` with
  `Args { bytes32 questId; bytes32[] entryIds; ScheduleWitness startsOn; ScheduleWitness endsOn; }`
  and `ScheduleWitness { bytes timestamp; address admin; }`. `entryIds[i]` is the entry behind
  the execution's `i`-th term id; its length must equal the term count.
- **The owner's path ignores the schedule witnesses**: the app may send them empty.
- **Terms** are `abi.encode(address wallet, bytes32 domainId, uint256 capPerQuest)`, exactly 96
  bytes. The self-delegation's cap is unused (the owner is never capped); the app signs
  `type(uint256).max`.
- **Timestamp text.** 1 to 12 bytes, each `'0'`-`'9'`, read as a base-10 unix time in seconds;
  anything else reverts `InvalidTimestamp(data)`. Twelve digits cannot overflow and reach past the
  year 30000. Leading zeros are accepted: the atom id is computed from the exact bytes, so
  `"0100"` and `"100"` are two atoms, each needing its own admin-held triple.
- **The enforcer recomputes every id**: `calculateAtomId(timestamp)`,
  `calculateTripleId(quest, starts_on | ends_on, atom)`, `calculateTripleId(entry, best of,
  quest)`. The args carry no term id.
- `parseTimestamp(bytes)` is public, so the app and tests read dates as the contract does.

## Alternatives considered

- **Pass the schedule triple ids**: they would still have to be recomputed to know which quest
  and predicate they belong to.
- **Packed encoding**: saves calldata but needs hand-written decoding of two dynamic fields.
- **Reject leading zeros**: no security gain; the admin decides which atom it holds.

## Consequences

- The app (step 4) builds `Args` with viem's `encodeAbiParameters` and the same tuple shape.
- A quest whose schedule atoms are IPFS dates (scheduled before ADR 0002) fails with
  `InvalidTimestamp`: it is not eligible for delegated votes, as ADR 0002 says.
