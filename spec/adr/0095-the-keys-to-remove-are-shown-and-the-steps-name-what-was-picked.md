# 0095 — The keys to remove are shown, and the steps name what was picked

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `apps/web/src/delegation/manager-security.tsx` (`Recovery`, `stepTitle`)
**Amends:** 0088 (point 3: the other keys behind a collapsed disclosure)

## Context

ADR 0088 folded the other keys behind "Also remove a key", so that a valid key is not removed by
mistake. Tested on a preview, the user found two problems:

- The option to remove a key should not be hidden: it is part of what the form can do.
- With no key ticked, the progress still read "Add the new key, remove the ones you picked", and
  listed "Re-sign the delegations you ticked" with nothing ticked.

## Decision

- "Also remove a key" is a group always shown, its keys unticked. Its hint says when to tick one
  and that leaving it unticked keeps that browser.
- The progress lists only the steps that will run, each named for what was picked: "Add the new
  key" with no key ticked, "…, remove the one you picked" or "…the ones you picked" otherwise. The
  re-sign step shows only when a listed delegation is ticked.

## Alternatives considered

- **Keep the disclosure, open by default**: a control that only hides what the user asked to see.
- **Keep the fixed step names**: they describe actions that are not happening.

## Consequences

- A removal still needs a tick, so a valid key is not removed by a plain "Add this browser".
- ADR 0094's "folding the keys away" no longer applies: unticking a key is what takes its
  delegations off the re-sign list.
