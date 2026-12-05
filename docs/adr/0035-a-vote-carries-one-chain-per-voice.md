# 0035 - A vote carries one chain per voice; a carried voice is one capped deposit

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** step 3 (spec ch. 5.2, G2); ported from branch `feat/voice-delegation` to the
MVP design (ADRs 0041-0049)

## Context

This ADR was first written on `feat/voice-delegation`, where a carried voice could withdraw and
deposit like the owner's (ADR 0025-0027) and `QuestScope` sat on every link (ADR 0016). That
branch was never merged; this version keeps its number and is corrected for the MVP design: a
delegate deposits only (ADR 0041), casts a voice once per quest in one execution (ADR 0042),
at most 1 TRUST per cast (ADR 0046), and only the chain's root carries `QuestScope`.

Spec ch. 5.2: the wallet calls `redeemDelegations` with one chain per voice it carries: its own
voice is `[self-delegation]`, a voice delegated to it `[A → B]`, a relayed one
`[B → C relay, A → B]`, leaf to root (ADR 0030). Each chain executes on its root voting account
and credits its root wallet. ADR 0013 makes the owner's move up to two single executions
(withdrawals, then stakes). `QuestScope` reads `abi.encode(questId, entryIds)` from the
redeemer's args, at most `MAX_TERMS_PER_CALL` term ids per execution (ADR 0048).

## Decision

- `buildVotesCall` takes a list of voices, each `{ chain, wallet, redeems, deposits }`, and
  emits them in the order given, each execution paired with that voice's chain. `wallet` is the
  receiver of every line of the voice. A voice with no line is skipped; a plan with none throws.
- The wallet's own voice (its `wallet` is the redeemer) keeps ADR 0013: withdrawals, then
  stakes, no cap.
- A carried voice (its `wallet` is not the redeemer) is one `depositBatch` execution. The
  builder throws, as programming errors the caller must prevent, on a carried voice with a
  withdrawal (ADR 0041), above 1 TRUST in total (`ValueLte`, ADR 0046), or listed twice in one
  call (its cast flag would refuse the second, ADR 0042).
- The args of each `QuestScope` caveat are set per execution from a witness
  `{ enforcer, questId, entryOf(termId) }`: the quest, and the entry atom behind each term id in
  the execution's order. `AllowedTargets`, `AllowedMethods` and `ValueLte` get empty args. Args
  are outside the EIP-712 hash, so the signed delegations are reused as they are.
- The builder also throws on a caveat it cannot give args to (a `QuestScope` chain without the
  witness, or a foreign enforcer), a term id whose entry is unknown, more than 32 term ids in
  one execution, a voice whose `QuestScope` terms name another wallet than its receiver, and
  chains whose leaves name different redeemers.
- `buildVoteCall` (step 1, the owner's voice alone) is the one-voice case; its call data is
  unchanged while `QuestScope` is not deployed.
- Each voice carries its own lines, so the builder serves either answer to the open flow
  question below; the hook that builds the lines decides.

## Alternatives considered

- **One split for every voice, in the builder** - fixes a user flow (spec silent) inside a
  service.
- **Split a carried voice's deposits over several executions** - the first sets the cast flag
  and the second is refused (ADR 0042).
- **Clamp a carried voice to 1 TRUST silently** - would change the delegate's split without
  telling them; the caller shows the cap instead.

## Consequences

**Positive:**
- G2's transaction (C votes with its own, B's and A's voices) is one call.
- Step 1's vote is unchanged.

**Negative:**
- A wallet carrying many voices sends a long call (gas grows with the chains).

**Neutral (worth knowing):**
- Open user flows, for the user: does a carrier vote every carried voice with its own split, or
  one split for all; and which carried voices it casts (all castable ones, or a selection).

## References

- Spec: `spec-liquid-voting.md` ch. 3 (G2), 5.2, 5.3, 5.5
- Code: `apps/quest/app/lib/delegation/vote.ts`
- Related ADR: 0013, 0030, 0034, 0041, 0042, 0046, 0048
