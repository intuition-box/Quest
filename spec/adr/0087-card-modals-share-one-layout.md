# 0087 — The card modals share one layout

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/components/profile/ModalLayout.tsx`, `AccountCard.tsx`, `ControlDashboard.tsx`, `ManagerSecurity.tsx`; `spec/plan/profile-dashboard.md` ("Cards")

## Context

ADR 0082 opened each account card's settings in a modal. Seen on screen, the user found the modals
unpolished. The delegation account's showed a large empty gap under the title (the kit's
`DialogHeader` and `DialogContent` both pad by `pb-10`), then the note, the explorer link, a
sentence about the signers and the other sections, and the "Revoke everything" explanation in a
larger font than the rest, all stacked with no separation. The other modals had the same flaws.

## Decision

Every card modal follows one layout, top to bottom:

1. The title, with no gap under it: the gap is removed by our classes on `DialogHeader` and
   `DialogContent`; the shared kit is not edited.
2. A short intro: the card's note. All body text of a modal has one size.
3. "Details": a label/value list of the facts the modal already showed (label left, value right;
   data in mono, prose in sans). The delegation account adds Threshold, "1 of N" with N the
   wallet and the browser keys: its threshold is 1 (`.claude/rules/metamask-delegation.md`).
4. One section per group of actions, each under a small uppercase heading ("Top up",
   "Withdraw", "Browser keys", "Go to"). The delegation account's "Go to" holds pill links to
   "My delegates" and "Voices I carry" that close the modal.
5. "Danger zone" last, only where a destructive action exists: a block with a red border, its
   heading, a short explanation and the red action. The delegation account's is "Revoke
   everything", the browser account's "Remove this browser's key". "Declare lost" stays on each
   other-device key of the list (it acts on one key). Withdrawing is not destructive and stays
   a normal action.
6. A browser with no working key shows the recovery, unchanged, as the modal's first section.

The building blocks (`ModalSection`, `DetailList`, `Detail`, `DangerZone`) live in one file and
reuse the app's `ib-*` colours, radii and pill classes. The confirmation steps, focus handling,
status and alert roles and the facts each flow states are unchanged. The cards themselves do
not change. Refines ADR 0082.

## Alternatives considered

- **Keep each modal's own arrangement**: the user found it unpolished.
- **Edit the kit's `Dialog` spacing**: it is shared with Jérémy's screens; our classes override
  it where we use it.

## Consequences

- Every modal reads in the same order: what it is, its facts, what one can do, what cannot be
  undone.
- The "Signers: …" sentence of the delegation account becomes the Details' Signers and Threshold
  rows and the "Go to" links.
- The "Revoke everything" and "Remove this browser's key" triggers are red, as their
  confirmations already were.
