# 0078 — A Docs page shows the delegated-vote flow

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/routes/app+/docs.tsx`, `apps/quest/app/components/docs/DelegationFlowDoc.tsx`;
`spec/plan/delegation-account.md` ("Setup")

## Context

The delegation-account design (ADRs 0032-0043, 0065) splits signatures between the wallet (popups)
and the browser key (no popup). Members see the popups during setup, but the app does not explain
why later votes and delegations need none. The user asked for a Docs tab that shows the flow
diagram and the setup steps from the 2026-12-08 status page, in the app's code.

## Decision

Add a `/app/docs` route and a "Docs" entry in the sidebar, between Delegations and Profile. The
page holds two cards in the app's card style:

- the flow diagram as inline SVG: wallet, voting account, manager link, the delegate's delegation account, a
  relay, the DelegationManager and the MultiVault; mint (`ib-brand`) for what the browser key signs,
  white for the wallet, dimmed for ownership, execution and shares, dashed for the delegate's link;
- the seven setup steps, each tagged "wallet popup" or "key" (4 popups, ADR 0065).

Copy is in English like the rest of the app, with neutral roles ("Your wallet", "Delegate's
manager") rather than people's names. The page ships with PR #35, the design it documents.

## Alternatives considered

- **Keep the diagram on the external status page only**: members of the app never see it.
- **A separate branch from `dev`**: the page would describe a design `dev` does not have yet.
- **French copy as on the status page**: breaks the app's single language (`ui.md`).

## Consequences

- The page is static: no hook, no service, no chain read.
- A change to the setup sequence or the signing split updates this page in the same change.
