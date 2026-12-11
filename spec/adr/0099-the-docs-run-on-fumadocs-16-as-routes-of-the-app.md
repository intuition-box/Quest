# 0099 — The docs run on Fumadocs 16, as routes of the app

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `spec/plan/docs.md`; `apps/web/src/docs/`, `apps/web/src/routes/docs-page.tsx`
**Follows:** 0092 (React Router 8, React 19, Vite 8, Tailwind 4), 0093 (server rendering)

## Context

The documentation was first written on Remix 2 (PR #39), where Fumadocs had no adapter: it ran on
Fumadocs 15 behind nine workarounds, and rendered in the browser only. PR #46 moves the app to
React Router 8, React 19, Vite 8 and Tailwind 4. The user asked for the docs on that stack.

## Decision

- Fumadocs 16, wired as its own React Router example: the `fumadocsMdx()` Vite plugin,
  `defineDocs` for the collection, `RootProvider` for React Router, the search handler as it is.
- The fifty pages and the diagrams are carried over unchanged. No workaround is ported.
- The docs are rendered on the server, like the rest of the app: their text is in the HTML.
- The docs' stylesheet is a second Tailwind build that scans only Fumadocs' classes, linked on
  `/docs` only. The app's pages do not load it.
- `/docs` stays outside the app's shell; `/app/docs` redirects to it.
- ADR numbers 0094 to 0098 belong to branches open at the same time (PR #47 and the rename to
  "delegation account"); this record takes 0099 so they do not collide.

## Alternatives considered

- **Rebase PR #39**: its nine workarounds target tools the app no longer uses; most of its code
  would be deleted in the rebase.
- **Fumadocs' styles in the app's stylesheet**: one build, but Fumadocs' base rules (border and
  body colours) would apply to every page of the app.
- **A separate docs app**: refused by the user on 2026-12-08.

## Consequences

- PR #39 is replaced by this branch and can be closed.
- Three packages are added (`fumadocs-core`, `fumadocs-ui`, `fumadocs-mdx`), and `@types/mdx`.
- The developer pages still describe the old folder layout and need a review.
