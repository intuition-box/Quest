# 0049 — A follow costs one revocation and runs only when the float covers all

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/follow.ts`; ADR 0038 (the automatic follow)
**Corrects:** 0038 ("two user operations per moved delegation")

## Context

ADR 0038 said the follow needs the browser key's float for two user operations per moved
delegation. Building it showed that the new delegation is signed off chain, so only the
revocation is a user operation. A few cases also needed a rule.

## Decision

- **A follow is one user operation**: the revocation of the old delegation; the replacement is an
  off-chain signature handed to the publisher, signed only after the revocation succeeded.
- **All or nothing**: when the float cannot pay every follow due, none runs and the app shows the
  warning with the amount needed and held.
- **Not followed**: an expired delegation (block time at or past its expiry), a disabled one, a
  delegate with no live manager link while the delegation names one (`unlinked`, re-signed once
  the delegate links again, ADR 0039), and a delegate whose active DA is ambiguous.

## Consequences

- The gas per follow is the sum of the user operation's limits and the revocation's call gas,
  taken from the modules that define them.
