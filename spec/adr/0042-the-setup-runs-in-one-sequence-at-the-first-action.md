# 0042 — The setup runs in one sequence at the first action

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-manager.md` ("Setup"); ADR 0034 (the setup opens on any action)

## Context

The setup has three parts: the voting account, the delegation manager with its browser key and
gas float, and the manager link. They could run together, or each part could wait for the first
action that needs it (the manager link at the first delegation, for instance).

## Decision

The whole setup runs in one guided sequence, the first time the user acts (ADR 0034: vote,
delegate, submit). No part is deferred to a later action.

## Alternatives considered

- **Each part when first needed**: fewer popups up front, but the user meets setup screens
  several times, and an own vote without popup is not available until the manager link exists.

## Consequences

- `account-setup.ts` plans the parts in the plan's order and reports which are already done, so a
  sequence interrupted midway resumes where it stopped.
- Which popups the sequence can save (the gas float sent before `addSigner`, the DM deployed
  through the user operation's `initCode`) is a separate question for the user, measured on the
  fork.
