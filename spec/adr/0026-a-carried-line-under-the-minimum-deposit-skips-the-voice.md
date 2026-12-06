# 0026 — A carried line under the vault's minimum deposit skips the voice

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Extends:** 0018 (a voice that cannot be passed on is skipped, not refused), 0013 (planning a delegate's carried vote)
**Details:** `apps/quest/app/lib/delegation/delegate-vote.ts`, `revert-messages.ts`, `apps/quest/app/lib/hooks/useDelegateVote.ts`, `apps/quest/app/components/vote/CarriedVoices.tsx`, `apps/quest/scripts/e2e-testnet.ts`

## Context

A carried vote repeats the delegate's split scaled down to the chain's cap and the voting
account's budget (ADR 0013). The planner did not compare the scaled lines with the MultiVault's
minimum deposit, `getGeneralConfig().minDeposit` (0.001 tTRUST on 13579, 0.01 TRUST on 1155 on
2026-12-06, governance-configurable). On 13579, on 2026-12-06, `scripts/e2e-testnet.ts` scaled a
60/40 split to a 0.002 cap: lines of 0.0012 and 0.0008. The vault refused the 0.0008 line with
`MultiVault_DepositBelowMinimumDeposit()` (selector `0xe219a6cd`), which reverts the whole
`redeemDelegations`, every other voice with it. `revert-messages.ts` did not decode the error,
so the delegate read "Reverted with 0xe219a6cd".

## Decision

- **The voice is skipped with its reason.** Before the call is built, when any line of a carried
  voice, after scaling to the cap and the budget and leaving out the lines blocked by a counter
  stake (ADR 0013), is under `minDeposit`, that voice is not cast. It is reported
  `below-minimum` with the minimum it was checked against, like the skipped voices of ADR 0018
  (loop, zero cap) and ADR 0013 (used, budget empty). The other voices of the transaction still
  cast, and the skipped voice's delegation stays unused and its budget unspent.
- **A line equal to the minimum casts.** The vault refuses `assets < minDeposit`, the check the
  app's direct deposits already make (`lib/intuition/multivault.ts`).
- **The owner's split is never altered.** No line is dropped, raised to the minimum or
  redistributed. A line that the scaling rounds to zero is under the minimum too, so it skips the
  voice instead of disappearing.
- **The minimum is read live**, from the `getGeneralConfig()` read the planner already makes for
  the fee denominator, through the batched delegation client (ADR 0019). No value is hardcoded.
- **The copy** sits on the voice's row in "You carry N voices", in the existing "Not cast: …"
  line: "Line under the <minimum> minimum deposit: raise the cap or change the split.", the
  minimum formatted with `formatEther` and the currency symbol as the vote form formats it
  (`StakeDistribution.tsx`).
- **Safety net.** `revert-messages.ts` decodes `MultiVault_DepositBelowMinimumDeposit` and names
  it as the vault's minimum-deposit refusal, for a minimum raised between the plan and the
  transaction.
- **The end-to-end script** names a vault error in the revocation and simulation messages of step
  14d with `explain(check.reason)`.

## Alternatives considered

- **Drop the line under the minimum and cast the rest**: changes the owner's percentages without
  their say, and the remaining lines are no longer the delegate's split.
- **Raise the line to the minimum**: deposits more than the split gives, and can pass the cap the
  owner signed.
- **Refuse the whole cast**: one small voice would block every other voice the delegate carries.

## Consequences

- A delegate whose split has a small line skips the voices with a low cap or budget; it can
  change its split (a new personal vote), or the owner raises the cap (a new delegation).
- The delegate's own vote is unaffected: it is a direct deposit from its wallet through the vote
  form, which already leaves out lines under the minimum (`StakeDistribution.tsx`) and whose
  deposit service refuses them (`lib/intuition/multivault.ts`). The owner's direct vote is out of
  scope and unchanged.
- The check uses the minimum read when the vote is planned; a minimum raised by governance
  before the transaction lands still reverts it, and the decoder then names the cause.
