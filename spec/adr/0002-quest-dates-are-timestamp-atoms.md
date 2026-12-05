# 0002 — Quest dates are timestamp atoms

**Status:** Accepted
**Date:** 2026-12-05
**Details:** `spec/brainstorm/quest-delegation.md`

## Context

Long-lived delegations (ADR 0001) need the delegation enforcer to know each quest's voting
window. Quest dates are triples `(quest, starts_on | ends_on, <date>)`. The date atom is a
pinned IPFS Thing `{ name: "YYYY-MM-DD" }`, so its on-chain data is only `ipfs://…`: a
contract can't read the date.

## Decision

- Scheduling writes each date as an atom whose data is a unix timestamp as text
  (`"1765152000"`).
- A schedule triple counts only if it is a positive triple and an admin holds shares on it
  (the check of Liquid-Voting's `_verifyHops`). Anyone can create a competing triple.
- The delegate passes the schedule triples in the redeem args. A contract can't search
  triples.
- The app reads both formats. Quests scheduled before this keep their IPFS dates and aren't
  eligible for delegated voting.

## Alternatives considered

- **ISO date as text** (`"2026-12-08"`): readable, but needs a date library in Solidity.
- **JSON in the atom data**: impractical to parse on-chain.
- **A schedule registry contract**: one more contract, and the dates would leave the graph.

## Consequences

- The enforcer compares the parsed timestamps with `block.timestamp`. Never `block.number`:
  on this Arbitrum Nitro chain it is the parent chain's height.
- Timestamp atoms show as a number in the Intuition explorer. The app formats them.
