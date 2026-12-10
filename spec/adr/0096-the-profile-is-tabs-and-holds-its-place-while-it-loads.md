# 0096 — The profile is tabs, and holds its place while it loads

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `apps/web/src/routes/profile.tsx`, `apps/web/src/profile/profile-tabs.tsx`, `profile-tab.ts`,
`apps/web/src/profile/account-card.tsx` (`loading`), `apps/web/src/profile/profile-skeleton.tsx`
**Amends:** 0015, 0080 (the profile as one long page)

## Context

The profile was one page: setup, account cards, delegates, voices carried, history. Loading it for
a wallet already set up, the user saw it jump:

- "Connect your wallet" showed while the wallet known from the last visit reconnected.
- The setup panel showed for a wallet already set up, then left: the two reads it depends on do
  not land together.
- The cards read "Not set up" before the chain had answered.
- "Loading your delegates…" was one line, replaced by a tall panel.

Measured on a reload (layout shift score, lower is better): 0.52 before.

The user asked for skeletons, then for the page in tabs: three, or more if it reads better.

## Decision

- Four tabs: **Accounts** (setup and the account cards), **My delegates**, **Voices I carry**,
  **History**. One panel is drawn at a time. The tab is in the address (`?tab=delegates`,
  `?tab=voices`, `?tab=history`; Accounts has none), so a link can open one and a reload keeps it.
- Delegates and voices are apart: with several delegates their panel is taller than the screen,
  and the voices under it were out of sight. They are also the two sides of delegation, what the
  wallet gives and what it received.
- A link that names only an element (`#my-delegates-title`, `#voices-title`) opens the tab that
  holds it. The links the app writes carry the tab.
- While a wallet known from the last visit reconnects, the page shows its layout, not "Connect
  your wallet".
- An account card whose state is being read keeps its title and note and shows grey shapes where
  its address, figures and "Manage" go. It never says "Not set up" before the read.
- The setup panel waits for both reads.
- The delegates and the voices carried show shapes in a frame instead of a line of text. One
  `role="status"` line names what is loading; the shapes are hidden from screen readers, and stop
  pulsing under reduced motion.

Measured after: 0.03 on the same reload.

## Alternatives considered

- **Three tabs, delegates and voices under one "Delegation"**: the first cut. The voices stayed
  under a long list.

- **Routes per tab** (`/app/profile/delegation`), as the quest pages do: every tab would run the
  profile's reads again, or need a layout route to hold them. The reads are shared, so the tabs
  share one route.
- **Keep all panels mounted, hide two**: the hidden ones still read and render; drawing one keeps
  the first paint small.
- **A skeleton library**: one more dependency for a pulsing block Tailwind already gives.

## Consequences

- The delegates' reads start when their tab opens, not with the page, except those the
  cards need for their figures.
- A card with no figures once read is shorter than its placeholder: a small shift remains for an
  account not set up.
