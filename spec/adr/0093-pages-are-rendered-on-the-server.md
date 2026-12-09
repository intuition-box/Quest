# 0093 — Pages are rendered on the server

**Status:** Proposed (Claude, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/web/src/root.tsx`, `apps/web/src/components/providers.tsx`,
`apps/web/src/lib/wagmi.ts`, `spec/plan/uxui-foundation.md` (step 5)

## Context

The whole app sat inside `ClientOnly`. The server sent an empty page, and nothing showed until the
JavaScript loaded and ran. The wallet setup and the query cache were built once per module, which
on a server would be shared by every visitor. The WalletConnect project ID was read from
`window.ENV`, which nothing set, so production offered only browser wallets.

## Decision

- Every page renders on the server. Only effects, event handlers and query functions touch the
  browser (the browser key in IndexedDB, WebCrypto, `localStorage`).
- wagmi keeps its state in cookies, for 30 days like the wallet cookie. The root loader reads
  `wagmi.store`, checks its shape with zod and hands the page the wallet it holds, so the server
  renders the wallet the browser is about to restore. A cookie it cannot trust reads as "not
  connected" instead of failing every page. The whole Cookie header never goes to the page: it
  can hold HttpOnly cookies.
- The server builds a new wallet setup and a new query cache for every request. The browser keeps
  one of each for the visit.
- The WalletConnect project ID reaches the browser in the root loader's `env`, the same value the
  server uses.
- Nothing the server renders lives in a `.client.tsx` file: React Router empties those on the
  server.

## Alternatives considered

- **Keep `ClientOnly`**: a blank page until the JavaScript runs, nothing for link previews or
  search engines, and no line between browser and server code.
- **A `VITE_WALLETCONNECT_PROJECT_ID` build variable**: it works, but the ID already lives in the
  server's environment, and one place is enough.
- **wagmi's own cookie storage**: it writes a session cookie, which a browser restart drops.

## Consequences

- wagmi's state moves from `localStorage` to cookies when this ships. Wallet extensions that
  already trust the site reconnect on their own; WalletConnect users connect once more.
- wagmi's keys become `wagmi.*` cookies (its state, the last connector, the disconnect flags),
  and the loaders still read `bp-wallet`. They can share one source once the reconnect grace
  period of `WalletCookieSync` is checked again.
- Server and browser must render the same first frame. Nothing may read the clock, the locale or
  browser storage while rendering data the server also renders. Today the data loads in the
  browser after hydration, so both render the same loading state.
- The old kit's sidebar starts in its desktop layout on the server, so a phone shows it for a
  moment. Wave UI's sidebar replaces it in step 6.
