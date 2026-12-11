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
  `CLAUDE.md` says, with oxfmt sorting imports and Tailwind classes. The lint findings that
  need no refactor are fixed; the 242 left are fixed module by module in step 7, under a ceiling
  (`maxWarnings` in `.oxlintrc.json`) that only goes down. The format ran once, ahead of step 8.
- [x] Root scripts `dev`, `build`, `start`, `lint`, `format`, `format:check`, `typecheck` and
  `test`, each run across the workspaces
- [x] A CI workflow running `lint`, `format:check`, `typecheck`, `test` and `build` on every pull
  request into `dev` and `main`
- [x] `.nvmrc` pins Node 26.7.0. On Node 25 and later the tests turn off Node's own
  localStorage, which hid jsdom's and failed 13 tests.
- [x] Markdown stays out of the formatter, so the specs keep their hand-written tables

Typecheck was already red on `dev` (139 errors, 136 of them in the old kit). It is green since the
old kit imports its own folders by relative path, and its own type check leaves out its spec
files, which nothing runs.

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
  type-aware lint can now read them, so it finds more for step 7: 312 when this step ended.

### 5. Platform

Wave UI needs React 19 and Tailwind CSS 4. ADRs 0092 and 0093.

- [x] React Router 8 in place of Remix 2, with `appDirectory` set to `src` and every URL listed
  in `src/routes.ts`. The URLs themselves do not change.
- [x] React 19
- [x] Tailwind CSS 4, with oxfmt's Tailwind sorting pointed at the new stylesheet
- [x] Pages rendered on the server. The `ClientOnly` around the whole app goes, wagmi restores
  the wallet from a cookie, and only what needs the browser (browser keys, IndexedDB) waits for
  it. The type error in `components/providers.client.tsx` goes with it.

How it went:

- **The order.** React Router 7 first, as the official upgrade goes, then React 19, then Vite 8
  and Vitest 5 with React Router's v8 flags on, then React Router 8. Vite now resolves the `@/`
  alias itself, so `vite-tsconfig-paths` went, and so did `vite-env-only`, which nothing used.
- **Routes.** Route files have kebab-case names. Each one with a loader, an action or props takes
  its types from `./+types/<file>`. The URL list matches Remix's, except `/app+`, an accidental
  copy of `/app`: Remix's own file convention, left on beside remix-flat-routes, read
  `routes/app+/index.tsx` as a route named `app+`. Two bugs were fixed on the way:
  - `/app/quest` redirected to itself forever; it now goes to `/app`.
  - `/?redirectTo=` sent people to any site (an open redirect); it now takes only a path on this
    site, read the way a browser reads it, like the login page.
- **Entry files.** React Router's defaults do the same work, so `entry.client.tsx`,
  `entry.server.tsx` and the unused `polyfills.ts` are gone.
- **The image serves the app with Node.** Bun 1.3.13 cannot load React DOM 19.3's server build,
  and `bun run` already ran the app on Node locally and in CI. Bun still installs the packages.
- **Tailwind 4.** The brand font and the ib-* colors moved into `@theme` in `globals.css`. The
  old kit's theme plugin loads through `@config` (`apps/web/tailwind.config.ts`). For the kit,
  `globals.css` also keeps three things from Tailwind 3: the light border color, the button
  cursor and the inherited line height of `text-2xl` to `text-6xl`. The classes Tailwind 4
  renamed were renamed in the app and the kit: `outline-none`, `rounded-sm`, `flex-shrink`,
  `flex-grow`, `bg-gradient-to-*` and the `!` prefix. The kit moved to tailwind-merge 3 with
  them, which also fixed a hydration mismatch. It now declares that only its CSS has side
  effects, so Tailwind's own code stays out of the server and browser bundles.
- **`packages/1ui` is deleted.** Nothing used it once Tailwind 4 stopped loading its preset.
- **Server rendering.** wagmi keeps its state in 30-day `wagmi.*` cookies. The root loader reads
  `wagmi.store`, checks its shape with zod, and hands the page the wallet it holds; a cookie it
  cannot trust reads as "not connected" instead of failing every page. The server builds a new
  wallet setup and query cache for every request. The WalletConnect project ID now reaches the
  browser through the root loader: before, `window.ENV` was never set, so production offered
  only browser wallets. The kit's sidebar read `localStorage` while rendering; it now reads it in
  an effect.
- **One copy of React.** `use-sync-external-store` is overridden to 1.7, and the kit moved to
  Testing Library 16, so the lockfile holds one React, 19.3.
- **Review.** Three reviewers read the whole change. They found that a production-only install
  could not start the server (Tailwind was in its bundle), that a bad `wagmi.store` cookie failed
  every page, that a `redirectTo` with a character above U+00FF answered 500, and the heading line
  heights. All four are fixed, with tests for the cookie and the redirect.
- **Checks.** 137 type errors, all in the old kit, none left in the app. 862 tests pass in
  `packages/core` and 205 in `apps/web`. Lint has 308 findings, down from 312 at the end of step
  4: the four that went were in deleted code, and voiding the promises React Router now returns
  kept the upgrade from adding any. The build passes. A production-only install served by Node
  answers every page, `.data` request and endpoint as before, and pages hydrate with no mismatch
  at 375 px and on desktop.

### 6. Wave UI

- [x] `@waveso/ui` and `lucide-react` added, and `globals.css` importing Tailwind, Wave UI's
  styles and `packages/ui/src/theme.css`
- [x] Every primitive of the old kit replaced, and the sidebar marking the current page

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

- [x] `packages/buildproof_ui` deleted (`packages/1ui` went in step 5), with
  `apps/web/tailwind.config.ts`, `tailwindcss-animate` and what `globals.css` keeps from
  Tailwind 3 for it

How it went:

- **One swap.** Wave UI's theme and the old kit's could not share one stylesheet, so every
  control moved in one commit, and the kit was deleted in the next.
- **Wave UI 0.20 is patched.** Its `useIsMobile` reads the window while it first renders, so the
  server and the browser drew different sidebars. `patches/@waveso%2Fui@0.20.0.patch` starts it at
  not mobile, and its effect reads the width after hydration. Redo the patch or drop it with each
  upgrade. Two more gaps are worked around in the app. `SidebarMenuButton` drops its `render`
  when given a `tooltip`, so `RootLayout` puts the link and the tooltip together, and
  `PaginationLink` only renders a link, so the voting list pages with buttons.
- **The theme.** `packages/ui/src/theme.css` is a first draft of the brand on Wave UI's tokens
  (see Design, alongside). `<html>` is pinned to Graphite, and FOR and AGAINST keep stand-in
  colors (`--color-for`, `--color-against`), until step 7 moves every module onto the tokens.
  The theme cookie, `/actions/set-theme`, the client hints and the root loader's `requestInfo`
  are gone. Nothing read them, since `<html>` pinned the dark theme whatever they held.
- **The shell.** Wave UI's sidebar folds to icons with each label as a tooltip, marks the current
  page, and is a drawer on phones that closes once a link is chosen. Its open state is kept in a
  cookie the root loader reads, so the server draws it as the visitor left it. The mobile Connect
  button has its padding back.
- **Voting keeps its own components.** `ClaimRow` and `StakeSlider` live in `voting/`, not in
  `packages/ui` as the table planned, since only voting shows them. `StakeSlider` is built on
  Base UI's `Slider`, because Wave UI's fills from its start and a stake fills from the center.
  `EmptyStateCard` and `SegmentedControl` needed no replacement, since no page used them any more.
- **Tests.** jsdom has no `PointerEvent`, which Base UI creates, so `vitest.setup.ts` provides one.
  The tests that stood in for the kit's controls now drive Wave UI's.
- **Checks.** `dev` came in first, around its format commit (ADR 0091). No type errors, 862 tests
  pass in `packages/core` and 205 in `apps/web`, the format check and the build pass, and lint has
  no errors and 215 warnings, so its ceiling went down from 242.

### 7. Modules on tokens

One commit per module. Its classes move onto Wave UI's tokens by role, its arbitrary sizes and
radii onto Wave UI's, its lint findings are fixed, and what several modules show moves into
`packages/ui`.

- [x] `home`
- [x] `onboarding`
- [x] `quests`
- [x] `voting`, where the redeemed amount is also parsed with `parseEther` instead of
  `parseFloat`
- [x] `delegation`, with `DelegateCard` (ADR 0084) moving into `packages/ui` once it needs
  nothing from the app
- [x] `profile`, with `ModalLayout` (ADR 0087) moving into `packages/ui`
- [x] `members`
- [x] `activity`
- [x] `docs`
- [x] The shell

Also in this step:

- [x] The auth helpers (`requireUser` and the rest) build `redirectTo` from `request.url`, which
  ends in `.data` on a client navigation. Before any page loader calls them, switch them to the
  loader's `url`. Today only the get-vault-details endpoint does.
- [x] wagmi's keys are now `wagmi.*` cookies (its state, the last connector, the disconnect flags),
  and the loaders still read `bp-wallet`. Checked again with a WalletConnect wallet on
  2026-12-11, and they stay two, since wagmi clears its cookie at once when a reconnect fails
  (ADR 0101, proposed).
- [x] `env.server.ts` checks the environment with zod in `init()`, but nothing calls it. Call it
  when the server starts.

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

How it went:

- **One commit per module,** in the order above, then the core tests, the spelling, the auth
  redirect and the environment. Each passed lint, the format check, typecheck, the tests and the
  build, and was checked 375 px wide and on desktop, in both themes, and with the keyboard.
- **Tokens by role.** Colors follow the table, arbitrary sizes and radii take Wave UI's scale,
  and transitions its durations. Brand fills take `primary`; glows that must stay the exact mint
  take `accent`. Charts and the delegation graph draw with Wave UI's palette variables.
- **Controls.** What each page built by hand is a Wave UI component now: filters are
  `ToggleGroup`s, pickers `Select`s and `Combobox`es, the operations panel a `Dialog`, pills
  `Button`s and `Badge`s. Links that look like buttons take `buttonVariants` on a real `<a>`,
  since Wave UI's `Button` rendered as a link adds `role="button"`. The account picker is
  Wave UI's `Combobox`: it keeps what is typed, so an address the indexer doesn't know still
  counts, and shows a picked account's name with its short address beside it.
- **`packages/ui`.** `ModalLayout` moved there. `DelegateCard` stays in the app: it needs the
  account helpers and the reputation view.
- **Themes.** `<html>` is no longer pinned to Graphite: Paper follows a light system. The
  browser bar's color follows the theme, and so does RainbowKit's modal. The `ib-*` colors and
  the FOR and AGAINST stand-ins left `globals.css`.
- **Lint.** The warnings went from 242 to none, and lint denies them now. In the app the fixes
  were refactors: state read with `useSyncExternalStore` (the media query, the stored choice, the
  hydration flag, one shared clock), state adjusted while rendering instead of in an effect,
  `useEffectEvent`, and helpers moved out of component files. In `packages/core`'s tests every
  mock is typed, every `toThrow` names its error, and the fake chains throw on a read with
  unexpected arguments instead of asserting inside a `switch`.
- **Also in this step.** `requireUserWallet` takes the loader's `request` and `url`, and the
  helpers nothing called are gone. The environment is checked when the server loads
  `env.server.ts`, which a built server does as it starts. The old `init()` would have failed every
  start, and the variables nothing read are gone. The wallet cookies stay two (ADR 0101).
  `wagmi.store` keeps the connection through a WalletConnect reconnect, but wagmi clears it at
  once when a reconnect fails, and a wallet that answers late fails before it connects back. The
  five seconds of grace on `bp-wallet` absorb that.
- **Spelling.** Comments, docs and one variable moved to American spelling (color, behavior). The
  comment in `contracts/` waits for a `forge test` run.
- **Checks.** No type errors, 862 tests pass in `packages/core` and 213 in `apps/web`, the format
  check and the build pass, and lint passes with no warning.

### 8. Finish

Jeremie's pull requests 47, 49 and 50 (profile tabs and browser keys, the docs on Fumadocs 16,
the rename to "delegation account") and 22 (research on LiquidFeedback) were merged into `uxui`
ahead of `dev` on 2026-12-11, each moved onto Wave UI and the tokens in the commits after it. The
same day 47, 49 and 50 landed on `dev` as merge commits, and `dev` merged into `uxui` without
changing a file. 22 and 39 were closed: 22 is in `uxui`, and 49 replaces 39 (ADR 0099). Pull
requests keep landing on `dev` as merge commits, never squashed or rebased, so each merge of `dev`
into `uxui` brings nothing twice.

- [ ] `dev` merged one last time
- [x] The whole repo formatted with oxfmt in one commit, listed in `.git-blame-ignore-revs`. Done
  ahead of the other steps (2026-12-10), so that CI passes from the first merge into `dev`. A
  branch started before it merges `dev` around it, as ADR 0091 says.
- [ ] Every check in `CLAUDE.md` passes, and connect, vote, delegate, propose and schedule run on
  testnet 13579
- [ ] `uxui` pushed and opened as one pull request into `dev`

## Design, alongside (Saulo)

Step 6 needs the first item. The others land in step 7 or after the merge.

- [ ] `theme.css`, the brand on Wave UI's tokens for Paper and Graphite. `primary` is a mint that
  carries white text, since Wave UI's chosen items keep white text and today's mint gives 1.35
  to 1. A first draft is in (2026-12-10). Still open:
  - Graphite's surfaces are mid gray, and the brand's dark is near black (#09090B).
  - Mint text on Graphite reads at 2.4 to 3.2 to 1, and Wave UI has no token for it.
  - Wave UI's `subtle` text reads at 4.37 to 1 on Paper's cards and 3.12 to 1 on Graphite's,
    under the 4.5 to 1 `CLAUDE.md` asks. The app uses it in 99 places (measured 2026-12-11).
  - AGAINST in Wave UI's orange 500 (#BF5801) or the brand's #FC7840.
  - Whether success stays mint.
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
| Runtime | Node 26 runs the app and its tools, in the image too (ADR 0092) | Claude |
| Icons | `lucide-react`, the set Wave UI's own icons are drawn from | Claude |
| Package manager | bun, which installs the packages and starts the scripts | Claude |
| Themes | Paper and Graphite, following the system | Claude |
| FOR and AGAINST | `primary` and `warning` | Claude |
