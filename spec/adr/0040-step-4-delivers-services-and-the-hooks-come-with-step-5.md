# 0040 — Step 4 delivers the services; the hooks come with step 5

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-manager.md` ("Steps")

## Context

Step 4 of the delegation-manager plan builds the services (`apps/quest/app/lib/delegation/`,
`lib/quest/`). The hooks in `apps/quest/app/lib/hooks/` connect them to the screens. They could
switch to the delegation manager in step 4, before any screen uses them, or with the screens in
step 5.

## Decision

- Step 4 delivers the services, their vitest suites, the fork suite and `scripts/e2e-testnet.ts`
  rewritten on the services and run against 13579.
- The hooks switch to the services in step 5, with the screens that call them.

## Alternatives considered

- **Hooks in step 4**: the app could be exercised on testnet one step earlier, but the hooks
  would change twice, once without their screens and once with them.

## Consequences

- At the end of step 4 the testnet check runs the app's own services from
  `scripts/e2e-testnet.ts`, not the stress-test scripts. The check in the browser comes with
  step 5.
