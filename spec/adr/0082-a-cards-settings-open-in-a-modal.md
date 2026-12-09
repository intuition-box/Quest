# 0082 — A card's settings open in a modal

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/components/profile/AccountCard.tsx`; `spec/plan/profile-dashboard.md` ("Cards")

## Context

ADR 0080 opened each account card's settings in place with "Expand", as the onboarding's delegate
cards do. Seen on screen, the user found it ugly: an expanded card grows far taller than its
neighbours (forms, the key list, the recovery) and breaks the diagram's rows.

## Decision

- Each card keeps its figures; a "Manage" button opens its settings in a modal titled with the
  card's name, using the app's existing `Dialog` (as the vote page's setup dialog does).
- One modal is open at a time; closing it sends nothing.
- Supersedes the "Expand grows it in place" part of ADR 0080; the rest of 0080 stands.

## Alternatives considered

- **Expand in place** (ADR 0080): breaks the layout of the diagram.
- **A side panel**: a new visual pattern in the app.

## Consequences

- The diagram keeps its shape whatever is open.
- The cards' footers say "Manage" instead of "Expand".
