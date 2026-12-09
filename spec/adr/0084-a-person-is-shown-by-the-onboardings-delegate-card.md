# 0084 — A person is shown by the onboarding's delegate card

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/components/onboarding/DelegateCard.tsx`,
`apps/quest/app/components/profile/VoicesICarry.tsx`, `apps/quest/app/routes/app+/members.tsx`,
`apps/quest/app/lib/hooks/usePeople.ts`

## Context

The onboarding shows each candidate delegate as a card with what the Intuition graph says of it:
the Atlas counts (trusted by, collaborated with, followers, interacted with), its skills and tools,
the quests it voted on and the voices it carries. Elsewhere a person was a bare row: an avatar, a
short address or a name, and a status. "Voices I carry" and the Members page list people the user
judges in the same way (who gave me their voice, who decides as a member), without that context.

## Decision

- **Every person in "Voices I carry" and on the Members page is the onboarding's `DelegateCard`**,
  with its Atlas stats and everything it shows in the onboarding.
- **`DelegateCard` grows backwards compatible.** `onToggle`, `chosen` and `share` become optional:
  without `onToggle` the header is plain, with no checkbox. New optional props: `badge` (the pill a
  member wears, "Member" by default), `href` (the address line links to the explorer, on a card
  with nothing to choose) and `children` (content under the person, above the footer). The
  onboarding passes none of them and is unchanged.
- **"Voices I carry"**: one card per wallet the voices come through directly (the top level of
  `nestVoices`, ADR 0079). Under the person, inside the card: the voices it gave (quests, cap per
  quest, budget left, "Pass on to my delegates"), then the wallets whose voices it relays, nested
  one level per relay as compact rows named by their Intuition name.
- **Members page**: the approved members become a grid of cards, each with the "Approved" badge
  and an explorer link. The interim rule, the nominations and the "Nominate someone" form stay as
  they are.
- **One batched read per list.** `usePeople(accounts)` composes the onboarding's hooks
  (`useDelegateCandidates` for the quests voted and the Atlas labels, `useDelegateReputation` for
  Atlas and the voices carried, `useAccountNames`, `useQuestMembers`) once for the whole list; the
  query cache shares the reads with the onboarding.

## Alternatives considered

- **A second, smaller person card for these pages**: two cards for one person, and the Atlas
  context missing where the user decides about people.
- **Cards for the relayed wallets too, nested inside their carrier's card**: a card inside a card
  hides the relay nesting the ADR 0079 review asked for; the compact rows keep it readable.

## Consequences

- The Members page and the profile read what the onboarding reads (every live published link,
  Atlas on both networks, the Atlas account list on mainnet), cached a few minutes; a first visit to
  either page costs those reads.
- A member's name on the Members page comes from Atlas or the indexer's account label, like in the
  onboarding, no longer from the membership claim's subject atom.
- Any later change to `DelegateCard` shows on three screens.
