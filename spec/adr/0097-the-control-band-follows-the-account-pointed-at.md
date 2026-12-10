# 0097 — The control band follows the account pointed at

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `apps/web/src/profile/control-view.ts` (`controlView`), `control-band.tsx`,
`account-card.tsx` (`emphasis`, `onPoint`), `control-dashboard.tsx`
**Amends:** 0080 (the control line as one fixed sentence)

## Context

Between the two rows of account cards, one sentence said who controls what for all five accounts
at once. The user asked for it to be more visual and to react to the account looked at: the voting
account lights only the wallet; the delegation account lights every account with access to it, and
the text explains the permission.

## Decision

- Pointing at a card, or moving the keyboard focus into it, makes it the subject. The accounts
  that control it are lit (ring, and their connector), the others dimmed.
- The band shows the subject's name, one chip per controlling account with its verb ("Your wallet
  owns", "2 browser keys sign"), and what that control allows. A chip for what is not in place is
  dashed ("Agent later").
- Voting account: the wallet only. Delegation account: the wallet and the browser keys; the text
  says one signature is enough, what a signer can do, and that through the voting account's link
  the delegation account can only stake on votes, not withdraw. The arrow from the voting account lights too.
- The delegation account is named for what it is: a multisig, with its policy as "1 of N" (N =
  the wallet and the browser keys that sign; the threshold is always one, ADR 0032). The policy is
  a tag on its card, a chip in the band and a line of its settings; the band explains it: any one
  signer acts alone, which is why a browser votes without a popup.
- Wallet, browser account, agent: the direction is reversed, they light what they control.
- A delegation account the wallet was removed from does not light the wallet.
- With no subject the band keeps the general sentence and says to point at an account.
- The band has a fixed height on wide screens: the cards under it do not move as the text changes.

## Alternatives considered

- **Lines drawn from each controller to each account**: five accounts over two rows cross each
  other; lighting the cards says the same with less ink.
- **Click to select**: the cards already open their settings on "Manage"; a second click target
  would compete with it.

## Consequences

- On touch screens there is no pointer: the band changes when a card's control takes the focus,
  and otherwise shows the general sentence.
- `controlView` holds the permission wording in one place; a change to what a signer can do has to
  be reflected there.
