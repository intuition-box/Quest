# 0052 - A delegate casts every castable carried voice, with its own split, capped at 1 TRUST

**Status:** Proposed
**Date:** 2026-12-05
**Triggered by:** user decision (task B of the MVP plan); spec ch. 5.2, ADRs 0035, 0041, 0042,
0046, 0061

## Context

A delegate in the delegation window holds its own voice and the voices delegated or relayed to
it. ADR 0035 casts them in one `redeemDelegations`, one chain per voice; ADR 0041 makes a
carried cast a deposit only; ADR 0042 allows one cast per voice and quest; ADR 0046 caps each
carried cast at 1 TRUST (`ValueLte`); ADR 0061 makes `QuestScope` refuse a delegated deposit
on any curve but the vault's default. The services could build any combination; which voices
a delegate casts, with which amounts, was left to the user.

## Decision

The user decided:

- **Every castable carried voice, always.** When a delegate votes, every carried voice that is
  still castable (`voiceCastability`, ADR 0050: in the window, flag not set) is cast in the same
  transaction as the delegate's own vote. There is no option to exclude a voice: the planner
  takes no exclusion parameter, and a test pins that one passed in is a type error and changes
  nothing.
- **The delegate's split, as percentages.** Each carried voice deposits the delegate's own
  deposit lines, the same terms and amounts.
- **Scaled to the cap.** When those amounts total more than 1 TRUST, each carried voice
  deposits them scaled down proportionally to total at most 1 TRUST, keeping the percentages.
  Amounts round down; a line that rounds to zero is dropped. The delegate's own voice is not
  scaled.
- **Shown before signing.** `planDelegateVote` returns, per carried voice, the exact deposits and
  whether they were scaled, for the UI to show before the wallet asks to sign.
- **Default curve, read live.** The planner reads `getBondingCurveConfig().defaultCurveId` from
  the vault on each plan, and every line of the vote, the delegate's own included, uses it.

The voices deposit on the same terms one after the other in one call, so a carried line's
slippage floor is the shares it gets after the deposits before it. Floors read at the current
state made the fork revert with `MultiVault_SlippageExceeded`. The floor is the curve's shares
for the line, `previewDeposit(before + assets) - previewDeposit(before)`, lowered once per
earlier deposit on the term by `(den - entry - protocol) / (den - protocol)` (fees read live
with `getVaultFees` and `feeDenominator`): the entry fee a deposit leaves in the vault raises
the share price by at most that factor. Then the usual slippage applies. With today's 1% entry
and protocol fees, each earlier deposit lowers the floor by about 1%.

Two rules follow from earlier ADRs and are pinned by tests:

- A voice reached by two chains is cast once, by the first chain given; the other is reported
  as `carried-twice` (one cast per voice and quest, ADR 0042).
- A delegate whose own vote stakes nothing casts no carried voice: there is no split to repeat.
  Each such voice comes back in `notCast` as `no-split`, so none is left out silently.

The services are `lib/delegation/delegate-vote.ts`: `carriedSplit` (pure) and
`planDelegateVote` (reads, then builds the call through `buildVotesCall`). Voices that cannot be
cast come back in `notCast` with their reason, for the UI to explain.

## Alternatives considered

- **Let the delegate deselect a voice** - first offered, then removed by the user: a delegate
  who accepted a voice casts it.
- **A split per carried voice** - more control, more screens; the user chose one split.
- **Refuse a split above 1 TRUST** - forces the delegate to vote below 1 TRUST on its own voice
  to carry others.
- **Curve from the app's cached protocol config** - cached 10 minutes; a governance change of the
  default curve would make `QuestScope` refuse the vote (`CurveNotDefault`). One read per plan is
  cheap.

## Consequences

**Positive:**
- One button casts everything a delegate carries; nobody's voice is left behind silently.
- The amounts each owner's TRUST will move are known before signing.

**Negative:**
- One carried voice whose voting account holds less TRUST than its scaled split makes the
  whole transaction revert, and the delegate cannot leave it out. The preflight surfaces the
  revert before signing; what the app does then is an open question for the user.
- A scaled line can fall below the vault's minimum deposit and revert the same way.
- Two preview reads per line and carried voice.
- A carried voice cast late in a long call has a looser slippage floor (about 1% per earlier
  deposit on the same term): a front-runner could take that much of its shares. A voice moves
  at most 1 TRUST per cast.

**Neutral (worth knowing):**
- The UI wiring (the amounts screen, the reasons in `notCast`) is the UI task's (spec ch. 5.7).

## References

- Spec: `spec-liquid-voting.md` ch. 5.2, 5.4
- Code: `apps/quest/app/lib/delegation/delegate-vote.ts`, `delegate-vote.test.ts`
- Related ADR: 0013, 0035, 0041, 0042, 0046, 0050, 0061
