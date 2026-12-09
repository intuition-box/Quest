# Documentation at /docs, with Fumadocs

Status: being built (user, 2026-12-08). Branch `docs/fumadocs`.

## What was asked

A full iteration on the documentation, with Fumadocs, inside the Quest app (not a second app),
reached from "Docs" in the menu.

## Decisions

| Decision | Why |
|---|---|
| The docs are routes of the Quest app: `/docs` and `/docs/*` | user, 2026-12-08: "it should not be another app" |
| Fumadocs 15.8.5 (`fumadocs-core`, `fumadocs-ui`, `fumadocs-mdx` 13.0.8), not 16 | Fumadocs 16 needs React 19, Vite 7 and Next 16 or React Router 7. The app is on React 18, Vite 5, Remix 2 and Tailwind 3. 15.8.5 is the last line whose packages accept React 18 |
| Pages are MDX under `apps/quest/content/docs`, one folder per section with a `meta.json` | Fumadocs' convention; the sidebar is built from it |
| `/docs` renders without the app's menu and page container | Fumadocs' layout has its own sidebar, search and table of contents; nested in the app's, it had 510 px left for the text |
| `/app/docs` redirects to `/docs` | old links keep working |
| Search is Fumadocs' built-in index (Orama), served by `/api/docs-search` | no outside service |

## What had to be adapted

Fumadocs has no adapter for Remix 2, and 15.8.5 assumes newer tools in four places. Each
workaround is commented where it lives and goes away when the app moves to React 19 and Vite 6+.

| Problem | Workaround | Where |
|---|---|---|
| No Remix adapter | The four routing hooks and `Link` are given from Remix's | `app/lib/docs/framework.tsx` |
| The MDX plugin reads `this.environment` (Vite 6) | A wrapper gives it the mode from the resolved config | `vite.config.ts` |
| The generated file index uses `import.meta.glob`'s `base` option (Vite 6) | The index is written by hand, globs relative to the file | `app/lib/docs/collections.ts` |
| The plugin's own Vite settings load a second React in dev | `updateViteConfig: false` | `vite.config.ts` |
| The stylesheet is compiled with Tailwind 4; the app's PostCSS (Tailwind 3) refuses it | Served raw by a route, not through the CSS pipeline | `app/routes/docs-styles[.css].ts` |
| It puts every rule in `@layer`; the app's unlayered reset beats layered rules | The layers are removed when serving | `app/lib/docs/unlayer.ts` |
| One component renders a context as a provider (React 19 syntax) | A one-line package patch | `patches/fumadocs-ui@15.8.5.patch` |
| The search handler answers with `Response.json`, missing from Remix's fetch on Node | The search function is called directly | `app/routes/api.docs-search.ts` |
| The search dialog is loaded lazily, which React 18 needs a Suspense boundary for | A boundary around the layout | `app/routes/docs.$.tsx` |

## Limits

- The app renders in the browser only (`ClientOnly` in `root.tsx`), so the docs' text is not in
  the server's HTML: search engines and link previews do not see it.
- Fumadocs 15 no longer receives features; moving to 16 needs the app on React 19.
- The docs describe features that are in open pull requests (onboarding, Atlas attestations, the
  profile's account cards and "Remove this browser's key" in the theft and loss scenarios).

## Sections

| Folder | For whom | What |
|---|---|---|
| `guide/` | anyone | what Quest is, a week, voting, entries, proposals, results, members, activity, FAQ |
| `delegation/` | members | liquid voting, choosing delegates, shares and budget, domains, chains, setup, revoking, theft and loss scenarios, limits |
| `how-it-works/` | the curious, developers | architecture, ontology, voting account, delegation manager, delegations, publication, a delegated vote, resolution, security, deployments, decisions |
| `developers/` | developers, admins | running the app, structure, environment, reading and writing the graph, scripts, testing, contracts, admin tasks, deployment, writing docs, specs |

## To do

- Review each page against the code; the writers listed contradictions between specs and code.
- Bring the delegation flow diagram (`components/docs/DelegationFlowDoc.tsx`) into a page.
- Decide whether the docs should be server-rendered.
