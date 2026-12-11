# 0079 — The picker refuses the own wallet, and relayed voices nest under their carrier

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `apps/quest/app/components/profile/MyDelegates.tsx`,
`apps/quest/app/components/profile/VoicesICarry.tsx`, `apps/quest/app/lib/delegation/voice-tree.ts`;
PR #35 review comments of 2026-12-08

## Context

Jeremie tested PR #35 on 13579 with test accounts 6 and 7 and zet.box. Two display problems came out:

- After a wallet switch, "My delegates" kept account 6's row, so account 7 listed itself as its own
  delegate. The save refused it as a loop ("This delegation would close a loop"), after the user had
  already built the rest of the edit. The stale row itself was a bug (the editor now restarts when
  the connected wallet changes); the late refusal is the flow question.
- In "Voices I carry", a voice relayed through account 7 was a flat card beside account 7's own
  voice, with a small "relayed by" line: at a glance account 6 read like a direct delegator.

## Decision

- **The picker refuses the connected wallet.** Picking it shows "You can’t delegate to yourself." in
  place of the delegate's signal, and Add stays disabled. The loop check at save stays for longer
  loops.
- **Relayed voices nest under the wallet they come through**, one level per relay, from the voice's
  chain (owner first, the carrying wallet last). A carrier with no voice of its own to the wallet
  still gets a card, saying "Relays these voices; no voice of its own to you." The nesting is a pure
  service function, `nestVoices`, tested apart from the component.

## Alternatives considered

- **Keep only the loop check at save**: the error comes after the whole edit, on a mistake visible
  at the first click.
- **Keep the flat list with a bolder "relayed by"**: still reads as one direct delegator per card,
  and a longer chain shows only its last carrier.

## Consequences

- A relayed voice's "Pass on to my delegates" stays on its own row, inside its carrier's card.
- The top level of "Voices I carry" lists only wallets that delegate to the wallet directly or relay
  to it: one card per such wallet, not one per voice.
