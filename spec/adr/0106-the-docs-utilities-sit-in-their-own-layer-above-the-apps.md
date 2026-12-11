# 0106 — The docs' utilities sit in their own layer, above the app's

**Status:** Proposed (agent, 2026-12-11; the owner reported the two bugs, not this design)
**Date:** 2026-12-11
**Details:** `apps/web/src/docs/docs.css`; `spec/plan/docs.md`
**Follows:** 0099 (the docs on Fumadocs 16, with their own stylesheet)

## Context

The owner reported two bugs on `/docs`: the menu bar did not cover the page, and the table of
contents scrolled away. Both came from the two stylesheets a docs page loads (ADR 0099): the
app's (`globals.css`, on every page) and the docs' (`docs.css`, a second Tailwind build).

- **Nothing could stick.** The app's sheet sets `overflow-x: hidden` on `<html>` and on `<body>`.
  On `<body>` this computes `overflow-y` to `auto`, which makes the body a scroll container as
  tall as the page. Fumadocs' sidebar and table of contents are `position: sticky`: they stuck to
  the body, which never scrolls, and left with the page.
- **Two builds have no common order.** Both sheets write their utilities in the `utilities`
  layer, so the sheet read last wins at equal specificity. The dev server reads the app's last:
  its `flex` undid Fumadocs' `max-xl:hidden`, `md:px-*` and other variants the app does not use
  itself, so at 375 px the desktop table of contents kept a 16 px column and the top bar stopped
  short of the right edge. The build reads the docs' last: there the docs' `flex` would undo a
  diagram's `lg:hidden`. The two sheets also set the same theme variables (`--radius-md`,
  `--font-sans`) to different values, in the same layer.

## Decision

- `docs.css` declares the layer order `properties, theme, base, components, utilities, docs` and
  writes its utilities in `docs`. The order holds whichever sheet is read first, so a docs
  utility always outranks an app utility on a docs page.
- The docs build scans everything a docs page shows: Fumadocs' classes, `apps/web/src/docs/` (the
  diagrams) and `routes/docs-page.tsx`. Every class of a docs page is then in the `docs` layer,
  sorted by one Tailwind build.
- Wave UI's stylesheet is read with `@reference`, so the docs build resolves the app's tokens
  (colors, radii, fonts) to the same values as the app and sets no theme variable of its own
  against them.
- On docs pages `<body>` takes `overflow-x: clip` (`:root body`, which outranks the app's `body`
  rule in either order). It cuts the same overflow and makes no scroll container.
- The app's pages are untouched: `docs.css` is linked on `/docs` only.

## Alternatives considered

- **Load `docs.css` last everywhere**: fixes Fumadocs' variants and breaks the diagrams' the same
  way; and the order differs between the dev server and the build.
- **`body { overflow-x: clip }` in `globals.css`**: the rule is the app's, so the app's own
  sticky elements (the onboarding's filters, the vote's footer) may be held by it too. That was
  not checked, and changing every app page was out of scope here.
- **One Tailwind build for the app and the docs**: refused in ADR 0099 (Fumadocs' base rules
  would restyle the app).
- **The docs build without Wave UI's tokens**: smaller, but it leaves the two sheets disagreeing
  on `--radius-md` and `--font-sans` by load order, and a diagram's token class (`bg-surface`)
  out of the `docs` layer.

## Consequences

- The docs' stylesheet grows from about 17 kB to about 36 kB gzipped: `@reference` on Wave UI's
  stylesheet also registers its `@source`, so the utilities of Wave UI's components are written
  in the `docs` layer too. `@source not` did not remove them (Tailwind 4.3.5, bun's symlinked
  `node_modules`).
- Fumadocs' responsive variants now apply as written: the article has Fumadocs' own padding on
  desktop, which the app's sheet used to undo in development.
- A component used in an MDX page must live in `apps/web/src/docs/` (or be added as a `@source`
  in `docs.css`), or its responsive classes may lose to a plain one.
- The app's own pages keep `overflow-x: hidden` on `<body>`. Whether their sticky elements are
  affected is to be checked apart.
