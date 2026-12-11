# 0063 — How PRs #32-#34 are reconciled with the delegation account model

**Status:** Accepted (user, 2026-12-08; proposed to Jeremie)
**Date:** 2026-12-08
**Details:** ADR 0062; PRs #32, #33, #34 (opened by an autonomous agent on Jeremie's side), PR #35

## Context

ADR 0062 keeps PR #35's contract and services and ports PR #32's UI. PRs #32-#34 were written by
an autonomous agent working for Jeremie, not by Jeremie himself (correction to ADR 0062's
"his UI work"). Seven points remained on how to reconcile them.

## Decision

1. **We port PR #32's components and hooks** in step 5, onto PR #35's services; Jeremie reviews
   the step 5 PR.
2. **The enforcer bound on the manager link is not negotiable**: with stock enforcers only, a
   stolen browser key can deposit the whole budget on any MultiVault term (PR #32's own fork test).
3. **The browser key stays an extractable secp256k1 key** (ADR 0036): it submits the delegation account's
   user operations and pays its gas, which a non-extractable P-256 key cannot; the copy risk is
   handled by revoke everything (ADR 0060). The tradeoff is explained to Jeremie.
4. **A delegate's first vote may carry its setup** (deploy the delegation account, sign the manager link,
   vote), adopted in step 5 only if it costs no more popups than the separate setup (ADR 0042).
5. **The manager link is published under `has delegation manager`**, not `delegates to`;
   proposed to Jeremie as an ontology question (ADR 0053).
6. **PRs #33 and #34 are adapted on their side**: the report gives the exact changes (the v2
   payload's `to` for #33, `creditedRedeemer` for #34).
7. **Communication**: the report to Jeremie first, reviewed by the user and sent by them; then a
   short comment on PR #35 pointing to the comparison. PR #32 is not commented on before Jeremie
   answers.

## Alternatives

- Jeremie's side rebases PR #32 onto PR #35: its hooks do not compile against PR #35's services.
- A P-256 non-extractable key: every manager operation would need a separate gas payer, bringing
  back a wallet popup per vote.
- We edit PRs #33/#34 ourselves: their code is Jeremie's, touched only at the seam.

## Consequences

- Step 5 carries the port and the first-vote setup check.
- The report to Jeremie states that his agent's PRs overlap ours and what each needs.
