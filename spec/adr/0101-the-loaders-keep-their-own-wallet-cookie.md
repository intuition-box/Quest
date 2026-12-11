# 0101. The loaders keep their own wallet cookie

**Status:** Proposed (Claude, 2026-12-11)
**Date:** 2026-12-11
**Details:** `apps/web/src/lib/auth.server.ts`, `lib/wallet-cookie.ts`, `lib/wallet-state.server.ts`,
`lib/wagmi.ts`, `components/wallet-cookie-sync.tsx`
**Follows:** 0093 (pages are rendered on the server)

## Context

Since ADR 0093, wagmi keeps its state in the `wagmi.store` cookie, and the root loader reads it so
the server renders the wallet the browser is about to restore. The loaders that need a wallet
still read `bp-wallet`, which `WalletCookieSync` writes from wagmi's account and clears only after
a disconnect has lasted five seconds. ADR 0093 left a question open. Could the loaders read
`wagmi.store` too, so the wallet lives in one cookie, or does the grace period still do work?

It was checked on 2026-12-11 with a WalletConnect wallet, the slowest kind to reconnect, by
recording every change to both cookies through three full reloads of the profile and home pages.

- `wagmi.store` lost the connection once per load, for 1 to 8 ms. wagmi creates its store empty
  and saves it, then saves the state the server read from the cookie, both while the first render
  runs (`createConfig`, then `Hydrate`). No request is sent in between.
- It then kept the connection through the reconnect, which settled about half a second later.
- `bp-wallet` never changed.

wagmi's `reconnect` keeps the saved connection while it tries each connector, and clears it only
when none of them answers. That is the case `WalletCookieSync` was built for. An injected wallet
that took 1.5 s to answer made wagmi report a disconnect about a second in, then connected back.
There the reconnect fails, wagmi clears `wagmi.store` at once, and the wallet connects back a
moment later. A page opened in that moment would find no wallet and send the visitor to the login
page, the bounce the grace period fixed.

## Decision

- The loaders keep reading `bp-wallet`, and `WalletCookieSync` keeps its five seconds of grace.
  The root loader keeps reading `wagmi.store`, for the first render only.
- The two can become one once the grace moves into wagmi's own cookie writer.
  `walletStateCookie.setItem` would hold back a write that drops the connection for five
  seconds, a write that restores it would cancel it, and disconnecting from the app would write at
  once. That waits for a reload test with a wallet that answers late, which needs a browser with
  a wallet extension.

## Alternatives considered

- **The loaders read `wagmi.store` now.** It holds with WalletConnect, but a wallet that answers
  late would bounce the visitor to the login page again.
- **A signed session (SIWE).** The loaders would read a cookie the server issues after a
  signature, the only kind they could trust beyond reads. Nothing needs that yet, as
  `auth.server.ts` says, and every sign-in would ask for a signature.

## Consequences

- The wallet stays in two cookies, and `WalletCookieSync` stays the only writer of `bp-wallet`.
- Neither cookie proves who the visitor is. Both serve reads and display, never permissions.
