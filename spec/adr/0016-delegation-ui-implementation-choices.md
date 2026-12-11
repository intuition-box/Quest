# 0016 — Delegation UI: implementation choices

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Details:** `spec/plan/profile.md`, `spec/plan/voting-account.md`, `spec/plan/delegate-phase.md`; `apps/quest/app/lib/delegation/delegate-split.ts`, `own-split.ts`, `cast-history.ts`, `delegation-window.ts` (`questPhase`), `apps/quest/app/lib/hooks/use*.ts`, `apps/quest/app/components/profile/`, `components/vote/CarriedVoices.tsx`

## Context

ADR 0015 and the three plans decide what the profile page and the delegate's vote show. Building
them (step 5) needed choices the plans leave open: what "the delegate's split" is in amounts, how
the slider editor maps to signed delegations, what "the current total per quest" is, where the
"cast by" mark comes from, and where the phase indicator sits.

## Decision

- **The delegate's split** is every position its wallet holds on the quest's terms, FOR or AGAINST,
  valued at the vault's current price on the default curve (`getShares`, then `convertToAssets`).
  `planDelegateVote` then scales it to each cap and balance (ADR 0013).
- **Total per quest** is the sum of the caps of the owner's live delegations. "Casts covered" is
  the voting account's balance divided by it, rounded down; with no delegation there is no count
  and no low-balance alert.
- **One editor for "My delegates".** It starts from the live delegations: the total is their sum,
  each share its cap over the total (percent, two decimals, the last share taking the rounding).
  "Save changes" plans the difference (`planDelegateChanges`): a live delegation removed, or whose
  domain or share changed, is revoked; a new or changed one is signed and published. A share within
  one basis point per delegate of its live cap counts as unchanged. All revocations of one save go
  in one user operation (two popups), then one signature and up to two transactions per new
  delegation. "Edit" is this save; "Revoke" on a row revokes that delegation alone.
- **Refusals before any popup**: shares not summing to 100 %, a share at 0 %, a cap that rounds to
  zero, the same delegate twice on one domain, signing before the voting account is set up and
  funded, a missing `delegates to` predicate, and a delegation that would close a cycle (the cycle
  warning of ADR 0004 blocks the save and names the loop).
- **Relays under a delegate** are read from what the delegate (and, below it, each carrier)
  published, three levels deep.
- **"Cast by <delegate>"** comes from the DelegationManager's `RedeemedDelegation` logs whose
  `rootDelegator` is the wallet's voting account, read from block 0, matched to the feed by
  transaction hash.
- **Phase indicator**: a short note after the status line of an ongoing quest's overview, only for
  quests dated by timestamp atoms: "Your vote. Delegates vote from …", "Delegates vote until …",
  "Last day: owners only." Not on the quest card, which stays Jeremie's open point
  (`spec/brainstorm/onboarding.md`).
- **No prefilled amounts**: the funding, top-up, withdrawal and total fields start empty; the
  amount is the user's (spec/plan/voting-account.md "Decided" 2).
- **Where**: the profile page is `/app/profile`, the route the wallet menu already linked to, with a
  "Profile" item in the sidebar; the low-balance badge sits beside the wallet button. The carried
  voices sit under the vote page's own split; outside the window they show one line with the
  opening time, and nothing once it closed.

## Alternatives considered

- **The split from the indexer's positions**: the indexer lags the delegate's own vote, which the
  carried call must follow.
- **The split as the delegate's last deposits rather than its holdings**: it would repeat amounts
  the delegate has since withdrawn.
- **A total per quest stored off chain**: a second source of truth beside the signed caps.
- **One "Edit" dialog per delegate**: the shares are coupled (they sum to 100 %), so changing one
  changes others; one editor saves them together.
- **A cycle warning that still lets the owner sign**: a cycle only wastes the voices in it; the
  plan says cycles are prevented in the UI.

## Consequences

- A delegate who withdrew its own vote has no split: every voice it carries shows `no-split`.
- Raising the total re-signs every delegation, since every cap changes.
- On a chain whose RPC limits `eth_getLogs` ranges, the "cast by" read and the setup's approval
  read need a starting block (the manifest's `deployBlock`).
- Not built in step 5, each left to the user: the per-delegate signal (votes on the last 5
  quests, top-3 rate), a screen to sign a relay, and an expiry input.
