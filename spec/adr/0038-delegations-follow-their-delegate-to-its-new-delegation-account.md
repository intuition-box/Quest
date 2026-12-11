# 0038 — Delegations follow their delegate to its new delegation account

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Supersedes in part:** 0037 ("Recovery beyond the warning is later", for the automatic follow only)
**Details:** `spec/plan/delegation-account.md` ("Delegate, relay, revoke"); ADR 0036 (the active DA)

## Context

ADR 0037 kept a delegator's voice given to a taken-over DA usable until the delegator revokes it,
and deferred the automatic follow with the other recovery measures. The user brought the automatic
follow back into v0.1 (2026-12-08): the delegator's browser key signs and revokes without a popup,
so following a delegate who moved costs the delegator nothing.

## Decision

- **When the app opens**, for each delegation or relay the user's DA signed that is not disabled,
  it compares the delegate DA with the active DA of the delegate's wallet (ADR 0036: the DA its live
  published manager link names; v1 with none).
- **On a mismatch** the browser key, with no popup:
  1. disables the old delegation (`disableDelegation`, a user operation it signs and submits);
  2. signs the same delegation (same domain, same cap, same `authority`, a fresh salt) to the
     active DA, which the publisher shares as any delegation (ADR 0027);
  3. shows "<name> moved to a new account: your voice followed".
- **The user can turn the follow off** in its settings; the app then shows ADR 0036's warning with
  the revoke and delegate-again actions instead.
- **The signal is the delegate's wallet alone.** The active DA is named by a manager link only the
  delegate's wallet can sign (through its voting account), so a stolen browser key cannot make
  delegators follow it.
- **Notifications outside the app (Discord or other) and Intuition triples as the registry stay
  later** (ADR 0037, `docs/notes/FUTURE.md`).

## Alternatives considered

- **Warning only (ADRs 0036, 0037)**: each delegator acts by hand; the voice stays exposed longer.
- **A registry read by the enforcer**: rejected in ADR 0037 (relays under an open delegation).

## Consequences

- The exposure after a takeover lasts until each delegator next opens the app, rather than until
  they act on a warning.
- The follow needs the browser key's gas float for two user operations per moved delegation; with
  no float the app falls back to the warning.
- Step 4 builds the active-DA lookup from published manager links and the follow; step 5 the
  message and the setting.
