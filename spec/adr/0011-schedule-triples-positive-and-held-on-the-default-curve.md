# 0011 — A schedule triple counts when it is positive and a listed admin holds it on the default curve

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADRs 0002 and 0005 count a schedule triple only if it exists, is a positive triple (not a
counter-triple) and is held by a listed admin. They do not say how positivity is read on the
vault, nor on which bonding curve the admin's shares count.

The vault's real ABI, probed with `cast call` on 2026-12-06 on testnet
`0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91` and mainnet `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e`:

| Call | On a triple | On its counter-triple | On an atom | On an unknown id |
| --- | --- | --- | --- | --- |
| `getVaultType(bytes32) returns (uint8)` | 1 | 2 | 0 | reverts `0xbdd4a699` |
| `isCounterTriple(bytes32)` | false | true | false | false |
| `isTriple(bytes32)` | true | true | false | false |
| `isTermCreated(bytes32)` | true | true | true | false |

(Probed with the `starts_on` triple `0x3c8927e7…6391e`, its counter `0x736969e2…7d7a` and the
`starts_on` atom.) `calculateTripleId(s, p, o)` returns the positive triple's id, and
`getTriple` returns the same `(s, p, o)` for the triple and its counter.

## Decision

- The enforcer computes the triple id itself with `calculateTripleId(quest, predicate, atom)`,
  which is positive by construction, checks `isTermCreated`, then requires
  `getVaultType(id) == 1` (TRIPLE). The `getVaultType` check is defense in depth: it holds for
  any id `calculateTripleId` returns, and it is the vault's own statement of positivity.
  `isTermCreated` runs first because `getVaultType` reverts on an unknown id.
- "Held" means `getShares(admin, tripleId, defaultCurveId) > 0`, with the default curve read live
  from `getBondingCurveConfig()` in the same call. Shares on the counter-triple or on another
  curve do not count.

## Alternatives considered

- **`isCounterTriple(id) == false`**: equivalent, but also true for atoms and unknown ids.
- **Any curve**: the contract cannot enumerate curves; the admin would have to name one in the
  args, one more witness for no gain.
- **Trust the triple's creator**: the vault does not expose a term's creator.

## Consequences

- A schedule triple created with exactly the triple cost leaves its creator with **no** shares:
  on 13579 the admin wallets hold 0 shares on every existing schedule triple (checked on
  `0x3c8927e7…6391e` and `0x24dc3632…1764`, 2026-12-06). Step 3 must have the admin deposit FOR
  on each schedule triple when scheduling, on the default curve.
- If governance changes the default curve, schedules held on the old curve stop counting until
  the admin deposits on the new one.
