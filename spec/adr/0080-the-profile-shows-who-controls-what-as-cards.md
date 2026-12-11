# 0080 — The profile shows who controls what, as one card per account

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `spec/plan/profile-dashboard.md`; `apps/quest/app/components/profile/`

## Context

Since ADR 0070 the profile's "Voting account" card held the budget, the key's gas, top-ups, the
withdrawal and a "Security" section (keys, recovery, revoke everything). The accounts behind a
wallet (voting account, delegation account, browser keys) and who controls which were nowhere
visible, and the recovery, which Jeremie and the user want to test on two devices, had no map to
follow. At the 2026-12-09 meeting Jeremie drew the accounts as boxes: the wallet, the browser account
and a future agent account above a "control" band; the voting account delegating to the delegation
account below.

## Decision

- The top of the profile becomes that diagram: one card per account (wallet, browser account,
  agent account, voting account, delegation account) and arrows for ownership, signing and the
  manager link.
- Each card holds the settings of its object and opens in place like the onboarding's delegate
  cards. The "Security" section is split: keys, their gas, "Declare lost" and the recovery go to the
  browser account card; revoke everything and the signers to the delegation account card; budget,
  top-up and withdrawal to the voting account card.
- The agent account is greyed with a disabled "Add" and "Coming soon".
- "My delegates", "Voices I carry", "History" and the setup at the top stay as they are.
- Voices carried show as "N passed on · M you cast yourself", neutral: keeping a voice is a choice.

## Alternatives considered

- **A summary on top of the unchanged sections**: no setting moves, but the page keeps two places
  for the same account.
- **The editors inside the delegation account card**: "My delegates" and "Voices I carry" are too
  large for a card.

## Consequences

- `VotingAccountSetup` keeps only the setup sequence; `ManagerSecurity` is split across the cards.
- The header's low-balance badge links to the voting account card.
- Supersedes the layout part of ADR 0070 (the "Security" section inside the voting account card).
