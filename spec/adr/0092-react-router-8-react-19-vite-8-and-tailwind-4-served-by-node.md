# 0092 — React Router 8, React 19, Vite 8 and Tailwind CSS 4, served by Node

**Status:** Proposed (Claude, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/web/react-router.config.ts`, `apps/web/src/routes.ts`, `apps/web/vite.config.ts`,
`apps/web/src/globals.css`, `apps/web/tailwind.config.ts`, `Dockerfile`,
`spec/plan/uxui-foundation.md` (step 5)

## Context

The app ran on Remix 2, whose last release is 2.17.5: Remix became React Router 7, and React
Router is now at 8. It used React 18, Vite 5 and Tailwind CSS 3, with routes read from file names
by remix-flat-routes. Wave UI, which replaces the old kits next (step 6), needs React 19 and
Tailwind 4. The Docker image served the app with Bun, while `bun run` already ran it on Node
locally and in CI, because the tools it calls start with a `node` shebang.

## Decision

- **React Router 8**, in framework mode, rendered on the server (ADR 0093). Every URL is listed in
  `src/routes.ts`, one line and a comment each. Route modules take their types from
  `./+types/<file>`, which `react-router typegen` writes. The entry files are React Router's
  defaults.
- **React 19.3**. React Router 8 needs 19.2.7 or later.
- **Vite 8 and Vitest 5.** Vite resolves the `@/` alias from `tsconfig.json` itself.
- **Tailwind CSS 4** through its Vite plugin, with the theme in CSS (`@theme` in
  `src/globals.css`). The old kit's theme plugin (`buildproof_ui`) is loaded with `@config` from
  `apps/web/tailwind.config.ts` until step 6 deletes the kit.
- **Node 26 serves the app** in the image, the version `.nvmrc` pins. Bun installs the packages
  and runs the scripts, as before.

## Alternatives considered

- **Stay on Remix 2**: no React 19 and no more releases.
- **Stop at React Router 7**: 8 is the current major, and 7's v8 flags were the way there.
- **Next.js**: a rewrite of every route and loader, where React Router keeps them.
- **Keep Bun as the server runtime**: Bun 1.3.13 cannot load React DOM 19.3's server build
  ("Expected CommonJS module to have a function wrapper"), and the app already ran on Node
  everywhere but in the image.
- **Tailwind's upgrade tool**: it cannot read a config built inside `vite.config.ts` or convert a
  preset, and it would have rewritten the kits just before they go. The renamed classes were
  renamed by a script instead.

## Consequences

- Route files have kebab-case names. `typecheck` and `lint` run `typegen` first, since the
  `./+types` files are generated and ignored by git.
- `json()` is gone: page loaders return plain objects, endpoints return `Response.json`, and the
  set-theme action returns `data()` to set its cookie. `navigate`, `revalidate` and `submit`
  return promises.
- The old kit declares that only its CSS has side effects, so Tailwind's own code stays out of
  the server and browser bundles. Without that, a production-only install could not start the
  server. `packages/1ui`, which nothing used once its preset left the Vite config, is deleted.
- Loaders get the raw `request` and a clean `url`: on a client navigation `request.url` ends in
  `.data`, so a redirect target is built from `url`.
- Tailwind 4 needs Safari 16.4, Chrome 111 or Firefox 128.
- The image is built on `node:26.7.0-slim`, with bun copied from the official bun image. The
  server runs with Node's experimental `localStorage` turned off.
