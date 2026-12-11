# intuition.box app

The intuition.box DAO app grows module by module, starting with quests, then delegation, voting,
proposals, a members directory, payments and more. Several people build it, so this file is the
standard they share and the code follows it.

## Rules that never bend

- **Addresses and IDs, never names.** A wallet is known by its address, an atom or a triple by
  its term ID, in every key, lookup, link, cache and call. ENS and display names are only for
  people to read in the interface.
- **Amounts stay exact.** On-chain amounts are `bigint` wei from the chain to the screen. A typed
  amount is parsed from its string with `parseEther`, never through a float. Floats are for
  scores and percentages.
- **No secret in the browser.** Every `VITE_*` variable ends up in the public bundle.
- **Wave UI's tokens only.** Every color, radius, shadow and duration comes from Wave UI's
  tokens, which `packages/ui/src/theme.css` maps to the brand. Never a new token, never a raw
  value in a component.
- **One source of truth.** One component per thing shown, one module per rule, one word per
  idea. Find the existing one before writing a second.
- **Decisions are written down.** A choice someone may question later gets an ADR in
  `spec/adr/`.
- **When rules conflict,** security comes first, then funds and data, then the person using the
  app, then performance, then the developer.

## Words

Use the glossary's words in code, copy, comments and docs. Each term has an Avoid line with words
not to use. A new idea gets its glossary entry before it gets a name in the code.

@spec/CONTEXT.md

## Stack

| Job | Use |
|---|---|
| App | React 19 on React Router 8, rendered on the server |
| Components and tokens | Wave UI (`@waveso/ui`) on Base UI, Tailwind CSS 4 |
| Icons | `lucide-react`, the set Wave UI's own icons are drawn from |
| Chain | wagmi, viem and RainbowKit, the Intuition indexer (GraphQL) and MultiVault |
| Data | Loaders on the server, TanStack Query for chain and indexer reads in the browser |
| Client state | `useState` inside one component, `@xstate/store` when shared, XState for flows with steps |
| Validation | zod |
| Tests | Vitest and Testing Library, Foundry for `contracts/` |
| Lint and format | oxlint (type-aware) and oxfmt |
| Package manager | bun, with workspaces |
| Runtime | Node 26 (`.nvmrc`) for the app and its tools, in the image too. The testnet scripts run on bun |
| Deploy | The `Dockerfile`, on Coolify |

No second library for a job this table covers.

## Commands

```sh
bun install
bun dev                  # http://localhost:8080, reads apps/web/.env (see README)
bun run lint             # oxlint
bun run format           # oxfmt, and format:check to verify
bun run typecheck
bun run test
bun run build
```

`contracts/` is a Foundry project, tested with `forge test` from that folder.

## Checks before pushing

- `lint`, `format:check`, `typecheck`, `test` and `build` pass, as CI runs them.
- A change to `contracts/` passes `forge test`, fork tests included (`contracts/.env.example`).
- A change to a flow that sends transactions (vote, delegate, propose, schedule) runs on testnet
  13579 first, through `packages/core/scripts` and the OWS test wallets.
- A UI change is checked 375 px wide and on desktop, in both themes, and with the keyboard alone.

## Test wallets (OWS)

The testnet wallets `trust-testing-account1` … `10` can share one mnemonic. OWS signs at HD index 0
unless told otherwise, so **the wallet name alone does not choose the key**: without an index, every
one of them signs as account 1.

- Pass the index every time: account N is `--index N-1` on the CLI, or the `index` argument of the
  SDK. Read it from the wallet's EVM derivation path as `packages/core/scripts/seed-testnet.ts` does,
  do not guess it.
- Never use `ows sign send-tx` for a wallet you have not checked. Sign without broadcasting
  (`ows sign tx`), recover the signer from the signed transaction, compare it with the address you
  mean, and only then send it.
- A "nonce too low" naming another address than the one you meant is this mistake, not a node
  problem: stop and fix the index.
- Prefer the scripts in `packages/core/scripts`, which pass each wallet's own index.

## Structure

```
apps/web/                  the app, built and served by the Dockerfile
  src/
    routes.ts              every URL, one line and a comment each
    routes/                one thin module per page (loader, action, meta, the page)
    quests/  voting/  delegation/  members/  profile/  onboarding/  activity/  docs/  home/
                           one folder per module, with its components, hooks and server code
    intuition/             the app's side of Intuition (queries, MultiVault hooks, indexer, pins)
    components/            the shell, and the controls several modules share (account picker, forms)
    lib/                   app plumbing (session, environment, wagmi, theme, logger, constants)
    test/                  the module mocks the hook tests share
    root.tsx  globals.css     the document around every page, and the styles
  public/
packages/
  core/                    the DAO's rules, with no React
    src/                   quests/, delegation/, intuition/, test/ (the fake network)
    scripts/               testnet seeding, quest resolution, testnet runs
    deployments/           the deployed contracts by chain ID (mainnet 1155, testnet 13579)
  ui/                      intuition.box's components on Wave UI
    src/                   theme.css (the brand on Wave UI's tokens), the brand marks, shared components
contracts/                 QuestVoteEnforcer (Foundry)
spec/                      glossary, plans, ADRs, research
```

- A file lives in the module that owns its subject, and other modules import it from there.
  Controls several modules share go to `components/`, app plumbing to `lib/`.
- Rules with no React go to `packages/core`. A component several modules show goes to
  `packages/ui` once it needs nothing from the app.
- `packages/core` never imports React, wagmi or the app, so its rules run the same in tests,
  scripts and the server.
- A server-only file ends in `.server.ts`. A browser-only one ends in `.client.ts`, and the server
  sees it as empty, so nothing the server renders may import it.
- Inside the app, `@/` points to `apps/web/src`. Packages are imported one file at a time
  (`@intuition-box/core/delegation/vote`, `@intuition-box/ui/delegate-card`,
  `@waveso/ui/button`).

## Code

- **TypeScript.** Strict, and no `any`. `interface` for object shapes, `type` for unions and
  intersections. Types are explicit where a module meets another and inferred inside it.
  `unknown` is narrowed with a type guard. A cast carries a comment saying why, except on a hex
  literal (ADR 0077). zod checks everything that comes in from outside (forms, loaders, the
  environment, external APIs).
- **Errors.** Handled where they come in (the wallet, the chain, the indexer, what a person
  types) and never swallowed. A wallet or contract failure reaches the person as the sentence
  `walletFailure` or `revertMessage` gives, from `packages/core/src/delegation`. A failing page
  shows its own `ErrorBoundary`, never a blank app.
- **Names.** Files and folders in kebab-case (`delegate-card.tsx`, `use-voting-account.ts`).
  Components and types in PascalCase, functions and variables in camelCase with functions named
  by their verb, constants in SCREAMING_SNAKE_CASE. Hooks start with `use`, event handlers with
  `handle`, booleans with `is`, `has` or `can`.
- **Imports.** React and the framework first, then packages, then `@/`, then relative paths,
  sorted by the formatter. Never through a barrel (an `index.ts` that re-exports).
- **React.** Rendered on the server unless a part needs the browser. Keys come from the data,
  never the index. Every effect cleans up what it starts. A component's props are an exported
  interface. A route module takes its types from `./+types/<file>`, which
  `react-router typegen` writes (`typecheck` and `lint` run it first).
- **Style.** oxfmt decides (two spaces, semicolons, double quotes, trailing commas, 80 columns).
  Strict equality. Comments say why, not what, and are fixed or deleted with the code under
  them.
- **Leftovers.** Unused code, files and dependencies are deleted, never kept for later.
- **Tests** sit beside their file as `*.test.ts` or `*.test.tsx`. The happy path first, then the
  errors, then the edges. Rules are tested as plain functions, components with Testing Library.

## UI

- **Wave UI first.** Every control is a Wave UI component (`@waveso/ui/button`, `dialog`,
  `menu` and the rest). One the app needs and Wave UI lacks is built in `packages/ui` on Base UI
  and Wave UI's tokens.
- **Components own their look.** A page passes a component its data and callbacks, never a size,
  a color or a copy of its behavior, and never a string of classes standing in for a component.
- **Themes.** Paper and Graphite follow the system, and every screen works in both.
- **Copy.** Sentence case for titles, labels and buttons. Capitals only for acronyms, tickers
  (TRUST) and short badges, never for a title or a sentence. One short sentence per message, in
  the glossary's words. American spelling (color, behavior).
- **Accessibility.** Real elements (`button`, `a`, `label`), every control usable and visible
  from the keyboard (`focus-visible`), text contrast of at least 4.5 to 1, zoom never blocked.
- **Motion.** Wave UI's durations and springs, behind `motion-safe:`, so nothing moves under
  `prefers-reduced-motion`.
- **Mobile first.** Every screen works 375 px wide before it is laid out for larger screens.
- **Inline styles** only for values computed at runtime.

## Branches and pull requests

- Branch from `dev` and open the pull request into `dev`. `dev` goes to `main` to release.
- One concern per pull request, small enough to review in one sitting.
- A commit subject names the area, then what changed, with the ADR number when one applies
  (`Profile dashboard: no divider above the card footer`).

## Specs

Plans and design notes live in `spec/`, not at the repo root. This overrides the global
rule of saving `plan-<description>.md` in the current directory.

- `spec/brainstorm/<topic>.md`: ideas being explored, open points not settled.
- `spec/plan/<topic>.md`: decided, ready to build, being built or done.
- `spec/research/<topic>.md`: background reading the decisions draw on, its sourced notes in
  `spec/research/<topic>/`.
- `spec/adr/NNNN-<decision>.md`: one decision per file (context, decision, alternatives,
  consequences). Number them in order.

Add every new document to the index in `spec/README.md`, with its status. Move a brainstorm
to `plan/` once its open points are settled, and update its status when the work is done.
