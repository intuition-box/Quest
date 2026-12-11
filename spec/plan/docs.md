# Documentation at /docs, with Fumadocs

Status: built on the new stack (user, 2026-12-10). Branch `docs/fumadocs-foundation`, on top of
`foundation-ci` (PR #46). It replaces the first version (branch `docs/fumadocs`, PR #39), written
for Remix 2.

## What was asked

A full iteration on the documentation, with Fumadocs, inside the Quest app (not a second app),
reached from "Docs" in the menu. Then (2026-12-10): the same documentation, on the stack of PR #46.

## Decisions

| Decision | Why |
|---|---|
| The docs are routes of the Quest app: `/docs` and `/docs/*` | user, 2026-12-08: "it should not be another app" |
| Fumadocs 16 (`fumadocs-core` and `fumadocs-ui` 16.20, `fumadocs-mdx` 16.1), set up as its React Router example | The app is now on React 19, Vite 8, React Router 8 and Tailwind 4, which Fumadocs 16 supports as they are (ADR 0099) |
| Pages are MDX under `apps/web/content/docs`, one folder per section with a `meta.json` | Fumadocs' convention; the sidebar is built from it |
| `/docs` renders without the app's menu and page container | Fumadocs' layout has its own sidebar, search and table of contents |
| `/app/docs` redirects to `/docs` | old links keep working |
| Search is Fumadocs' built-in index (Orama), served by `/api/docs-search` | no outside service |
| The docs' stylesheet is its own Tailwind build, linked on `/docs` only | Fumadocs' base styles would otherwise restyle the app's pages |
| The docs' utilities are in a `docs` layer above the app's, and cover Fumadocs and the diagrams; `<body>` clips its overflow on `/docs` (ADR 0106) | two builds have no common order, and a body that hides its overflow is a scroll container nothing can stick in: the sidebar and the table of contents scrolled away |

## Where it lives

| What | Where |
|---|---|
| The pages | `apps/web/content/docs` |
| The collection and the page tree | `apps/web/src/docs/source.ts` |
| The page route, the search, the redirect | `apps/web/src/routes/docs-page.tsx`, `routes/resources/docs-search.ts`, `routes/docs-redirect.ts` |
| The components a page can use | `apps/web/src/docs/mdx-components.tsx` (Fumadocs' own, and the diagrams of `visuals.tsx` and `delegation-flow-doc.tsx`) |
| The stylesheet and Quest's colours | `apps/web/src/docs/docs.css` |
| The MDX compiler | `fumadocsMdx()` in `apps/web/vite.config.ts` |

## What the first version needed and this one does not

The first version carried nine workarounds for Remix 2, React 18, Vite 5 and Tailwind 3: a
hand-made framework adapter, a wrapped MDX plugin, a hand-written file index, a stylesheet served
raw with its layers removed, a package patch, a search handler called by hand. None is needed any
more, and none was ported.

## Limits

- The docs describe features that are in open pull requests (the profile's tabs, "delegation
  account" as the new name of the delegation manager).
- The app's stylesheet is loaded on the docs too; the docs' stylesheet sets borders back to
  Fumadocs' colour (`docs.css`).
- A component an MDX page uses lives in `apps/web/src/docs/`, which the docs' stylesheet scans
  (ADR 0106).

## Sections

| Folder | For whom | What |
|---|---|---|
| `guide/` | anyone | what Quest is, a week, voting, entries, proposals, results, members, activity, FAQ |
| `delegation/` | members | liquid voting, choosing delegates, shares and budget, domains, chains, setup, revoking, theft and loss scenarios, limits |
| `agent/` | members | a member's own agent: what it can do, the setup, changing limits, stopping, the agent signer, risks and known limits |
| `how-it-works/` | the curious, developers | architecture, ontology, voting account, delegation manager, delegations, publication, a delegated vote, resolution, security, deployments, decisions |
| `developers/` | developers, admins | running the app, structure, environment, reading and writing the graph, scripts, testing, contracts, admin tasks, deployment, writing docs, specs |

## To do

- Review each page against the code: the developer pages were written for the old folder layout
  (`apps/quest`, Remix) and name files that moved.
- Pre-render the docs at build time, so they are served as static files.
