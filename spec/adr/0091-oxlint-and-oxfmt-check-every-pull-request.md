# 0091 — oxlint and oxfmt check every pull request

**Status:** Accepted (Saulo, 2026-12-09)
**Date:** 2026-12-09
**Details:** `.oxlintrc.json`, `.oxfmtrc.json`, `.github/workflows/ci.yml`, `.nvmrc`, `CLAUDE.md`
("Code", "Checks before pushing"), `spec/plan/uxui-foundation.md` (step 3)

## Context

The repo had Prettier, with plugins to sort imports and Tailwind classes, and no linter: the
ESLint setup went when the monorepo was trimmed to this app. Prettier ran by hand on the app
folder only, with no semicolons and single quotes, a style that differs from Saulo's other
projects (Wave UI, Wave Cues). Nothing ran the type check or the tests on a pull request, and the
type check was already red on `dev`. On Node 25 and later, 13 tests failed because Node's own
`localStorage` hid the one jsdom provides.

## Decision

- **oxlint** lints the repo, type-aware (through `oxlint-tsgolint`, TypeScript 7's checker), with
  the React, TypeScript, oxc, unicorn, jsx-a11y and Vitest plugins. Warnings fail the run, and so
  does a disable comment that disables nothing. It skips the old kits, `contracts` and `spec`.
- **oxfmt** formats it: two spaces, semicolons, double quotes, trailing commas, 80 columns. It
  sorts imports in the order `CLAUDE.md` gives (React and the framework, then packages, then `@/`,
  then relative paths) and sorts Tailwind classes, including inside `cn`, `cva` and `clsx`. It
  skips the old kits, `contracts` and Markdown, so the specs keep their hand-written tables.
- The root scripts `lint`, `format`, `format:check`, `typecheck` and `test` run across the
  workspaces.
- A CI workflow runs `lint`, `format:check`, `typecheck`, `test` and `build` on every pull request
  into `dev` and `main`, with each action pinned to a commit.
- `.nvmrc` pins Node 26.7.0. The tests turn off Node's own `localStorage` on Node 25 and later.

## Alternatives considered

- **Keep Prettier and add ESLint**: two tools, both slower, and ESLint's type-aware rules are the
  slowest part of a lint run.
- **Biome**: one tool for both, but its type-aware rules infer types themselves instead of using
  TypeScript's checker.
- **Keep no semicolons and single quotes**: the team's code would read differently from the
  libraries it is built on.

## Consequences

- The repo is formatted once, in one commit at the end of the foundation plan, listed in
  `.git-blame-ignore-revs`. Formatting waits for that commit so that merges from `dev` stay
  small, and `format:check` fails until then.
- The lint findings (312 when the plan's step 4 ended) are fixed module by module in step 7, and
  the type check turns green when step 6 deletes the old kits. Until then these checks fail on
  `uxui`.
- TypeScript 7 rejects `baseUrl` and non-relative `paths`, so the app's and the packages'
  tsconfigs use neither. The old kit keeps its own until step 6 deletes it.

## Update, 2026-12-10

CI passes before the plan's steps 6 to 8, so that it can gate every merge into `dev` from the
first one (Jérémie). What changed from the consequences above:

- The repo was formatted now, in one commit listed in `.git-blame-ignore-revs`. A branch started
  before it merges `dev` around that commit. It merges `08e6c953` first, runs `bun run format`
  and commits, records the format commit with `git merge -s ours 9243436d`, then merges `dev`.
  Keeping its own side of each conflict instead drops the lint fixes `dev` made in the files it
  also changed.
- The 66 lint findings that needed no refactor are fixed. The 242 left stay warnings under a
  ceiling, `maxWarnings` in `.oxlintrc.json`: CI fails on any error and on any warning above it.
  Step 7 lowers the ceiling with each module, and `denyWarnings` comes back when it reaches zero.
  It reached zero on 2026-12-11, and `denyWarnings` is on.
- The type check is green without deleting the old kit: its 142 imports by bare folder name are
  relative paths, and its own type check leaves out its spec files, which nothing runs.
