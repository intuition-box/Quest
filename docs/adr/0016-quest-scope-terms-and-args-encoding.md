# 0016 - QuestScope terms, args and execution shape

**Status:** Proposed (taken in task B; redemption bound per ADR 0025 and 0027; budget per ADR 0026)
**Date:** 2026-12-05
**Triggered by:** task B (spec ch. 5.5): the caveat needs a byte layout for `_terms` and `_args`

## Context

Spec ch. 5.3 gives `QuestScope` four terms (the owner's wallet, the collection, the verifier,
the net budget per quest of ADR 0026) and ch. 5.5 says the redeemer supplies "the entry and quest atom ids behind each `termId`" in
`_args`. The four allowed methods (`deposit`, `redeem`, `depositBatch`, `redeemBatch`) carry one
`termId` or an array of them. `AllowedMethodsEnforcer` (v1.3.0), the other caveat that reads
the calldata, accepts only a single call type in default execution mode, so an ERC-7579 batch
execution could never pass the whole set anyway.

The framework runs every caveat of every link of a chain against the same execution, so the
receiver, the only value the execution names, must equal the wallet in the terms of every link.

## Decision

- **Terms**: `abi.encode(address wallet, bytes32 collectionId, address verifier, uint256
  budget)`, exactly 128 bytes; any other length reverts `InvalidTermsLength`. `wallet` is the
  voice owner's wallet, the receiver every deposit and redemption must name, on every link of
  that voice's chain. `budget` is the most TRUST, net, delegates may move from the voice per
  quest (ADR 0026): 1 TRUST (`1e18`) on voice delegations and relays, `0` on self-delegations
  and leaves, where `0` means no cap. Every link's non-zero budget is compared to the one net
  amount of the voice, so the tightest budget in a chain applies; the owner's voice delegation
  always carries one, which is what protects the owner.
- **Args**: `abi.encode(bytes32 questId, bytes32[] entryIds)`, `entryIds[i]` the entry atom
  behind `termIds[i]`; one quest per execution, since a voice and its lock are per quest.
  Arrays of different lengths revert `ArgsLengthMismatch`.
- **Execution**: single call type, default execution type, target the MultiVault set at
  deployment, selector one of the four methods. Read from the calldata: `receiver`, the term
  ids, their curve ids, and for redemptions the shares burned per term (`deposit`: receiver,
  termId, curveId; `redeem`: receiver, termId, curveId, shares; the batch methods: receiver,
  termIds, curveIds, assets or shares). The batch arrays read must have the term ids' length
  (`BatchLengthMismatch`). The execution's value is a deposit's TRUST. Slippage bounds are not
  constrained. The selector tells a redemption (`redeem`, `redeemBatch`) from a deposit; a
  delegate's redemption is bounded by the delegated share count (ADR 0025, 0027, rules in
  ADR 0017).
- **Caveat set around it** (ADR 0021, 0025, 0026): every link allows the four methods on the
  vault (`AllowedTargetsEnforcer`, `AllowedMethodsEnforcer`); no link carries
  `NativeTokenTransferAmountEnforcer`: the spending cap is `QuestScope`'s net budget. Voice
  delegations and relays carry `budget = 1e18`, self-delegations and leaves `budget = 0`.
- **Bound**: an execution carries 1 to `MAX_TERMS_PER_CALL = 32` term ids, which bounds every
  loop. 32 covers a split over every entry of a quest FOR and AGAINST at the current
  quest sizes.

## Alternatives considered

- **Terms as a packed struct (`abi.encodePacked`)** - 20 bytes saved per caveat, but the app,
  the script and the tests already decode with viem/`abi.decode`; packed layouts invite offset
  bugs.
- **Args without the quest (entries only)** - the quest cannot be read back from a triple id
  without `getTriple`, and a per-entry quest would let one execution touch several quests and
  several locks.
- **Accepting ERC-7579 batch mode** - the rest of the caveat set rejects it; one
  `redeemDelegations` already takes several executions (spec ch. 2).

## Consequences

**Positive:**
- Terms are decoded with the standard ABI; `getTermsInfo` and `getArgsInfo` expose them.
- Every loop bounded by a constant.

**Negative:**
- A relay or a leaf delegation for a carried voice must name that voice's owner as `wallet`,
  so a wallet signs one leaf per voice it carries (ADR 0022).
- The curve id of a deposit is not checked: a delegate may deposit on another curve, still on
  the owner's wallet and on a validated entry; the share count is kept per curve.
- A budget of 0 sets no cap: a voice delegation signed with `budget = 0` lets its delegates
  move the voting account's TRUST without limit (within the other checks). The app must sign
  `1e18`.

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.3, 5.5
- Related rule: `.claude/rules/metamask-delegation.md`, `.claude/rules/solidity.md` (bounded loops)
- Related ADR: 0003, 0006, 0008, 0021, 0022, 0024, 0025, 0026, 0027
