# 0090 — One app and two packages, one folder per module

**Status:** Accepted (Saulo, 2026-12-09)
**Date:** 2026-12-09
**Details:** `CLAUDE.md` ("Structure"), `spec/plan/uxui-foundation.md` (step 4)

## Context

The app lived in `apps/quest/app`. Its code was sorted by kind rather than by subject: components
in `components/`, hooks in `lib/hooks`, server code in `.server/`, browser code in `.client/`,
plus `consts/`, `config/`, `layouts/`, `types/` and `lib/services`. The rules of the DAO, with no
React in them, sat in `lib/delegation`, `lib/quest` and `lib/intuition` beside code that uses
hooks. Seven path aliases pointed into it, and 52 of its 315 file names were in PascalCase.

The DAO will add proposals, a members directory, payments and more, and several people build it
with Claude. A new module needs one obvious home, and a rule needs to run the same in the app,
the tests, the scripts and the server.

## Decision

- The app is `apps/web` (`@intuition-box/web`), with its code in `src/`. Each module has one
  folder with its components, hooks and server code (`quests/`, `voting/`, `delegation/`,
  `members/`, `profile/`, `onboarding/`, `activity/`, `docs/`, `home/`). The app's side of
  Intuition is in `intuition/`, the shell and the controls several modules share in
  `components/`, app plumbing in `lib/`, and the mocks the hook tests share in `test/`.
- The rules with no React are `packages/core` (`@intuition-box/core`): `quests/`, `delegation/`,
  `intuition/`, and the fake network the tests share. It never imports React, wagmi or the app.
  Its testnet scripts and the addresses of the deployed contracts live beside it.
- intuition.box's components on Wave UI are `packages/ui` (`@intuition-box/ui`), starting with
  the brand marks.
- A server-only file ends in `.server.ts` and a browser-only one in `.client.ts`, in the module
  that owns it, instead of living in a dot folder.
- Every file and folder name is in kebab-case.
- One alias, `@/`, points to `apps/web/src`. Packages are imported one file at a time through
  their `exports` (`@intuition-box/core/delegation/vote`), never through a barrel.

## Alternatives considered

- **Keep `apps/quest`**: the app is no longer only about quests.
- **`apps/web/app`**: an `app` folder inside an `apps` folder reads as a mistake.
- **Folders by kind (`components/`, `hooks/`, `services/`)**: a change to one module touches
  several folders, and nothing says where a new module goes.
- **One package per module**: more manifests and build settings than the team needs today. A
  module becomes a package when another app needs it.

## Consequences

- Every file moved once, as pure moves, in the step 4 commits. `dev` merges follow each file to
  its new place.
- The files of the old dot folders are now type-checked. TypeScript's `**/*.ts` pattern skips
  folders whose name starts with a dot, so they never were, and one type error surfaced in a
  test.
- The app's and the packages' tsconfigs have no `baseUrl`, as TypeScript 7 and the type-aware
  lint require. The old kit keeps its own until step 6 deletes it.
- Route files keep their old names until the switch to React Router, which lists every URL in
  `src/routes.ts`.
