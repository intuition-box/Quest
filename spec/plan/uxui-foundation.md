# Foundation

Status: plan, decided (Saulo, 2026-12-09), being built on `uxui`.

## Goal

Bring the whole repo to what `CLAUDE.md` describes, so the DAO's next modules (proposals, the
members directory, payments) are built on one structure, Wave UI and one set of tools.

## How it lands

- `CLAUDE.md` comes first, in its final shape, and is committed.
- Each step below is one commit or more that brings the code closer to it, with typecheck, tests
  and build passing. Nothing is pushed in between.
- `dev` is merged into `uxui` every day. Step 4 moves every file once, as pure moves, so those
  merges follow each file to its new place. A file `dev` adds in an old place is moved after the
  merge.
- The repo-wide format is the last commit, so the daily merges stay small.
- When the code matches `CLAUDE.md` everywhere, `uxui` is pushed and opened as one pull request
  into `dev`.

## Steps

### 1. Rules

- [x] `CLAUDE.md` in its final shape
- [x] This plan

### 2. Cleanup

Less code to move, lint and upgrade in every step after this one.

- [x] Remove the 17 dependencies of the app that nothing imports (`@conform-to/react`,
  `@conform-to/zod`, `@epic-web/remember`, `@paralleldrive/cuid2`, `@pinata/sdk`, `@urql/core`,
  `urql`, `@vidstack/react`, `axios`, `cloudinary`, `date-fns`, `did-session`,
  `domain-functions`, `dotenv`, `form-data`, `framer-motion`, `jotai`) and its 6 unused dev
  dependencies (the four `@content-collections/*`, `@types/express`, `@types/morgan`)
- [x] Delete `packages/api` and `packages/graphql`, which nothing imports
- [x] Delete `app/styles/vote.css` (its selectors are used nowhere), the unused files of
  `app/types`, and the `@images` and `@assets` paths that point to missing folders
- [x] Replace the three barrels (`app/types/index.ts`, `lib/intuition/index.ts`,
  `app/consts/index.ts`) with imports from the files that define each thing
- [x] Drop `maximum-scale=1.0, user-scalable=no` from the viewport, so pages can be zoomed

Each commit of this step was checked on its own. It installs from its own lockfile, adds no type
error, passes the tests and builds.

### 3. Tools

- [x] oxlint (type-aware) and oxfmt in place of Prettier and its two plugins, configured as
  `CLAUDE.md` says, with oxfmt sorting imports and Tailwind classes. Lint findings are fixed
  module by module in step 7, and the format runs once in step 8.
- [x] Root scripts `dev`, `build`, `start`, `lint`, `format`, `format:check`, `typecheck` and
  `test`, each run across the workspaces
- [x] A CI workflow running `lint`, `format:check`, `typecheck`, `test` and `build` on every pull
  request into `dev` and `main`
- [x] `.nvmrc` pins Node 26.7.0. On Node 25 and later the tests turn off Node's own
  localStorage, which hid jsdom's and failed 13 tests.
- [x] Markdown stays out of the formatter, so the specs keep their hand-written tables

Typecheck was already red on `dev` (139 errors, 136 of them in the old kit). It stays red until
step 6 deletes the kits.

### 4. Structure

Pure moves and renames, with only the imports changed, so git follows every file. A first commit
splits three files in place, so the second one only moves.

- [x] Split in place. `useIntuitionQuery` leaves `graphql.ts`, the quest names leave the app's
  constants for `constants.ts` beside the quest rules, and the test harness's fake network leaves
  its React wrappers.
- [x] `apps/quest` becomes `apps/web` (`@intuition-box/web`), its code in `src/`
- [x] Each module in its folder (`quests/`, `voting/`, `delegation/`, `members/`, `profile/`,
  `onboarding/`, `activity/`, `docs/`, `home/`), with its components, its hooks from
  `lib/hooks` and its server code. The app's side of Intuition is in `intuition/`, the shell and
  the controls several modules share in `components/`, app plumbing in `lib/`.
- [x] Every file in kebab-case (`MyDelegates.tsx` becomes `my-delegates.tsx`, and the misspelled
  `CalcuateStakeValue.tsx` becomes `calculate-stake-value.tsx`). Route files keep their names
  until step 5, because the flat routes read the URLs from them.
- [x] `packages/core` with `lib/delegation`, `lib/quest` and `lib/intuition` (as `delegation/`,
  `quests/` and `intuition/`), the deployments and the scripts. The files that hold or call hooks
  (`ontology.ts`, `members.ts`, `scope.ts`, `standings.ts`, `multivault.ts`, `indexer.ts`) and
  `reward.ts`, which reads the app's admin list, went to the app whole.
- [x] `packages/ui` with the brand marks. `DelegateCard` stays in the app until step 7, as it
  imports app components.
- [x] One alias, `@/`, in place of the seven left in `apps/quest/tsconfig.json`
- [x] The `Dockerfile`, the README and every path that named `apps/quest`
- [x] The tsconfigs without `baseUrl` and with relative `paths`, as TypeScript 7 asks. The
  type-aware lint can now read them, so its findings rose from 276 to 303 for step 7.

### 5. Platform

Wave UI needs React 19 and Tailwind CSS 4.

- [ ] React Router 8 in place of Remix 2, with `appDirectory` set to `src` and every URL listed
  in `src/routes.ts`. The URLs themselves do not change.
- [ ] React 19
- [ ] Tailwind CSS 4, with oxfmt's Tailwind sorting pointed at the new stylesheet
- [ ] Pages rendered on the server. The `ClientOnly` around the whole app goes, wagmi restores
  the wallet from a cookie, and only what needs the browser (browser keys, IndexedDB) waits for
  it. The type error in `app/.client/providers.tsx` goes with it.

### 6. Wave UI

- [ ] `@waveso/ui` and `lucide-react` added, and `globals.css` importing Tailwind, Wave UI's
  styles and `packages/ui/src/theme.css`
- [ ] Every primitive of the old kit replaced, and the sidebar marking the current page

| Old kit | Wave UI |
|---|---|
| `Button`, `buttonVariants`, `pillCls`, `dangerPillCls` | `button` |
| `Input` | `input` |
| `Checkbox` | `checkbox` |
| `Dialog` and its parts | `dialog` |
| `DropdownMenu` and its parts | `menu` |
| `Tooltip` and its parts | `tooltip` |
| `Toaster`, `toast` | `toast` |
| `Pagination` and its parts | `pagination` |
| `SegmentedControl` | `toggle-group` |
| `SidebarLayout`, `SidebarNavItem` | `sidebar` |
| `Skeleton` | `skeleton` |
| `MultiSlider` | `slider` |
| `Text` | plain elements on Wave UI's type sizes |
| `EmptyStateCard`, `ClaimRow` | components in `packages/ui` built on `card` and `item` |
| `Icon` and its 14 icons | `lucide-react` |

- [ ] `packages/1ui` and `packages/buildproof_ui` deleted, with their Tailwind preset and
  `brand.tailwind.ts`

### 7. Modules on tokens

One commit per module. Its classes move onto Wave UI's tokens by role, its arbitrary sizes and
radii onto Wave UI's, its lint findings are fixed, and what several modules show moves into
`packages/ui`.

- [ ] `home`
- [ ] `onboarding`
- [ ] `quests`
- [ ] `voting`, where the redeemed amount is also parsed with `parseEther` instead of
  `parseFloat`
- [ ] `delegation`, with `DelegateCard` (ADR 0084) moving into `packages/ui` once it needs
  nothing from the app
- [ ] `profile`, with `ModalLayout` (ADR 0087) moving into `packages/ui`
- [ ] `members`
- [ ] `activity`
- [ ] `docs`
- [ ] The shell

| Role | Today | Token |
|---|---|---|
| Titles, main text | `text-white`, `text-white/90` to `/80` | `text-contrast` |
| Body text | `text-white/75` to `/50`, `text-ib-text` | `text-muted` |
| Hints | `text-white/45` to `/25` | `text-subtle` |
| Outline of a card, a dialog, a page region | `border-white/*` | `border-edge` |
| Divider, outline of a control | `border-white/*` | `border-line` |
| Card | `bg-ib-card` | `bg-surface` |
| Brand, FOR | `ib-brand` | `primary` |
| Caution, AGAINST | `ib-orange`, `text-amber-400` | `warning` |
| Error, what cannot be undone | `ib-red`, `text-red-400` | `danger` |

### 8. Finish

- [ ] `dev` merged one last time
- [ ] The whole repo formatted with oxfmt in one commit, listed in `.git-blame-ignore-revs`
- [ ] Every check in `CLAUDE.md` passes, and connect, vote, delegate, propose and schedule run on
  testnet 13579
- [ ] `uxui` pushed and opened as one pull request into `dev`

## Design, alongside (Saulo)

Step 6 needs the first item. The others land in step 7 or after the merge.

- [ ] `theme.css`, the brand on Wave UI's tokens for Paper and Graphite. `primary` is a mint that
  carries white text, since Wave UI's chosen items keep white text and today's mint gives 1.35
  to 1.
- [ ] Google Sans Flex served from the app's own files instead of Google Fonts
- [ ] Logo rules for the mark and the wordmark (clear space, minimum sizes, each theme)
- [ ] The voice, how the product writes, on top of `spec/CONTEXT.md`
- [ ] A `/brand` page, and a brand skill in the repo so every contributor's Claude follows it
- [ ] UX research for each module (quests, proposals and votes, delegation, the members
  directory, payments) in `spec/research/`
- [ ] The information architecture, with navigation grouped by what people come to do, written
  into `routes.ts` and the sidebar

## Decisions

| Question | Decision | By |
|---|---|---|
| How it lands | One branch, `CLAUDE.md` first, pushed when the code matches it | Saulo |
| Design system | Wave UI | Saulo |
| Style | Semicolons and double quotes | Saulo |
| Tools | oxlint and oxfmt | Saulo |
| Structure | `apps/web/src`, `packages/core`, `packages/ui` | Saulo and Claude |
| Platform | React Router 8, React 19, Tailwind CSS 4 | Claude |
| Icons | `lucide-react`, the set Wave UI's own icons are drawn from | Claude |
| Package manager | bun, which the team, the `Dockerfile` and the scripts run on | Claude |
| Themes | Paper and Graphite, following the system | Claude |
| FOR and AGAINST | `primary` and `warning` | Claude |
