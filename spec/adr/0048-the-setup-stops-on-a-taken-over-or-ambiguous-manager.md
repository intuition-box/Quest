# 0048 — The setup stops on a taken-over or ambiguous delegation manager

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/account-setup.ts`; ADRs 0036, 0042, 0045

## Context

`account-setup.ts` reads which setup parts are done and plans the rest (ADR 0042). Three cases
needed a rule: a DM whose wallet is no longer a signer, two live manager links, and amounts that
are above zero but maybe too low.

## Decision

- **A taken-over DM** (deployed, the wallet not a signer) stops the plan with `manager-taken-over`;
  the recovery flow takes over (ADR 0036).
- **Two live manager links** stop the plan with `ambiguous-manager-link` until the user settles
  which link wins.
- **The budget and the float count as done once above zero.** A budget spent to zero is planned
  again. Whether an amount is enough is checked where it is spent (`floatCovers` before a key
  operation, the budget before a vote).
- **Adding the key without the first popup saver** takes two popups: the wallet signs the
  `addSigner` user operation, then sends `handleOps`, because `addSigner` is callable only by the
  EntryPoint or the DM itself. A fresh wallet needs 8 popups with no saver, 7 with one, 6 with both
  (ADR 0045).

## Consequences

- The recovery and tie screens are step 5 work, behind these two stop reasons.
