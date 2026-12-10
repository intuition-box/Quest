# 0072 — A vote tops up the key in an editable field; the setup stays blocking

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** ADRs 0034, 0042, 0070; `apps/quest/app/lib/hooks/useAccountSetup.ts`

## Context

ADR 0070 has a vote that finds the browser key's float too low ask the user to top it up, then go
through the key. Building step 5 left three points open: the top-up's amount, what cancelling the
setup started by a first vote does, and which cap per quest the setup signs into the manager link.

## Decision

- **Top-up at a vote**: an editable field pre-filled with 1 TRUST is shown before the wallet popup.
- **Cancelling the setup started by a first vote sends nothing**. There is no "vote from my wallet
  this time" escape: the setup stays blocking (ADR 0034).
- **The manager link's cap stays out of the setup screen** until the user decides where it comes
  from. The setup runs every step up to the link and stops before signing it; `useAccountSetup`
  takes no cap until then.

## Alternatives considered

- **A fixed top-up**: the amount is the user's call.
- **An escape to the wallet at the first vote**: a newcomer would never meet the setup.
- **A cap field at setup** (our recommendation, not taken yet): waits on the user's answer.

## Consequences

- Until the cap is decided, a fresh wallet's setup ends with the key added and no manager link:
  own votes go from the wallet ("no manager link") and nobody can delegate through its delegation account.
