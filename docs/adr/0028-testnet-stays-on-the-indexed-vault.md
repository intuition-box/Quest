# 0028 - Testnet stays on the indexed MultiVault 0x2Ece

**Status:** Accepted
**Date:** 2026-12-05
**Supersedes:** 0009
**Triggered by:** user question ("le multivault est indexé sur le testnet non ?") and a fork check

## Context

ADR 0009 moved the testnet build to MultiVault `0xF76d…C6c6`, read as the only v1.1.0 testnet
vault, with `0x2Ece…AB91` taken for a legacy one. That premise was not checked. The testnet
indexer (`testnet.intuition.sh`) indexes `0x2Ece…AB91` and not `0xF76d…C6c6`: of the last
atoms each vault created (blocks up to 9,539,005), the indexer knows those of `0x2Ece` and none
of `0xF76d`. Without the indexer the app sees no quest, position or vote.

Checked on an anvil fork of 13579, 2026-12-05: `0x2Ece…AB91` (implementation `0x7b32…2f94`)
has `approve(address,uint8)`, `depositBatch` and `createAtoms`; after `approve(B, BOTH)` from
wallet A, B deposited 0.5 TRUST with `receiver = A` and redeemed A's shares, paid to A. The
app's vitest suite, its 7 fork tests included (G1), passes against it.

## Decision

The testnet build stays on `0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91`, the vault the indexer
follows. `0xF76d…C6c6` is not used. The existing testnet quests stay where they are: no seed copy
is needed.

## Alternatives considered

- **`0xF76d…C6c6` with a new indexer** - no such indexer exists, and nothing that vault offers
  is missing from `0x2Ece`.

## Consequences

**Positive:**
- The app keeps its quests, members and votes; step 1's check can run on testnet.

**Negative:**
- Atom and triple costs differ between the two vaults (`getAtomCost` 1e15 on `0x2Ece`, 1e17 on
  `0xF76d`): costs stay read on chain, never hardcoded.
- `CLAUDE.md` and the intuition skill's network notes call `0x2Ece` legacy: to correct.

## References

- Spec: `spec-liquid-voting.md` ch. 2, 6
- Related ADR: 0009, 0020
