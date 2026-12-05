# 0034 - How the app builds self-delegations, voice delegations and relays

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3 (voice delegations); ported from branch `feat/voice-delegation` to the
MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, where every link carried `AllowedTargets`,
`AllowedMethods` with the four vote methods and `QuestScope` with a 1 TRUST net budget (ADR 0016,
0026). That branch was never merged; this version keeps its number and is corrected for the MVP
caveat table of ADR 0046: delegates deposit only (ADR 0041), a `ValueLte` of 1 TRUST caps each
delegated cast, and `QuestScope` sits on the owner's delegations only, not on relays.

Spec ch. 5.3 and ADR 0030 fix who signs what: the owner's voting account signs `A → B wallet`, a
carrier's wallet signs a relay `B wallet → C wallet` with the parent's hash as `authority`. The
spec does not say what the builders do with an impossible request.

## Decision

- **Self-delegation:** `AllowedTargets(MultiVault)`, `AllowedMethods(deposit, depositBatch,
  redeem, redeemBatch)`, then `QuestScope(own wallet, collection)` once the chain has a
  `QuestScope` config (ADR 0033). No cap. A stored self-delegation fits only if its caveats are
  exactly that set; with no config, step 1's rule stands (ADR 0012).
- **Voice delegation:** `AllowedTargets(MultiVault)`, `AllowedMethods(deposit, depositBatch)`,
  `ValueLte(1 TRUST)`, then `QuestScope(owner wallet, collection)` last, in that order and
  nothing else. The vault is the one the `QuestScope` config was deployed against.
- **Relay:** `AllowedTargets(MultiVault)`, `AllowedMethods(deposit, depositBatch)`,
  `ValueLte(1 TRUST)`, no `QuestScope`. Its `authority` is computed from the parent with
  `getDelegationHashOffchain`, never taken from a stored hash. Its parent must be a voice
  delegation or a relay (it starts with the capped deposit-only set): a self-delegation is never
  relayed, the owner hands their voice on with a voice delegation.
- `ValueLte` is the framework's canonical `ValueLteEnforcer` v1.3.0
  (`0x92Bf12322527cAA612fd31a0e810472BBB106A8F`), read from the SDK's chain-1 environment like the
  other enforcers (ADR 0010) and checked with `cast code` on 13579 and 1155 on 2026-12-05: same
  code hash `0x825495ce…ad19` on both.
- The builders throw on requests that can only be programming errors: a delegate that is
  `ANY_DELEGATE`, the zero address or the signer's own wallet; a relay whose carrier is not the
  parent's delegate (the chain would revert `InvalidDelegate`); a relay of a self-delegation; a
  `QuestScope` config of another chain.
- One signer, `signDelegation`, for every delegation the wallet signs: the same EIP-712 payload
  on the `DelegationManager` domain, checked on chain by ERC-1271 when the delegator is the
  voting account and by ECDSA when it is the wallet itself (relay).
- Cycles are not refused here: the app warns before signing (spec ch. 5.3, ADR 0036).

## Alternatives considered

- **The SDK's `createDelegation` with a scope** - its scopes add caveats of their own
  (ADR 0012), and the set must be exact for verification (ADR 0036).
- **`QuestScope` on relays too (the previous version of this ADR)** - its cast flag would be set
  by the first link and refuse the next one in the same chain (ADR 0046).
- **Relay a self-delegation** - would work on chain (the root `QuestScope` sees a delegated
  redeemer), but it hands on a delegation that allows redemptions, guarded only by the relay's
  methods; the voice delegation is the one path the spec describes.

## Consequences

**Positive:**
- The ADR 0046 table is enforced and tested in one place; one signing path for three kinds of
  delegation.

**Negative:**
- Changing the cap or the methods means re-signing every voice delegation and relay.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.3
- Code: `apps/quest/app/lib/delegation/voice-delegation.ts`, `self-delegation.ts`, `framework.ts`
- Related ADR: 0010, 0012, 0021, 0030, 0033, 0041, 0046, 0048
