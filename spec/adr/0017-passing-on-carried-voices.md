# 0017 — Passing on carried voices

**Status:** Accepted (user, 2026-12-06)
**Date:** 2026-12-06
**Details:** `spec/plan/profile.md` ("Decided" 8 and 9); ADR 0012 (chains, relays), ADR 0016 (the editor)

## Context

ADR 0012 allows relays: in A → B → C, B signs a delegation to C whose `authority` is the hash of
A → B, and may narrow its domain and cap. Step 5 shows relays but gives B no way to make one, and
the plans leave open what B delegates when it delegates.

## Decision

- **B delegates all its voices.** Saving "My delegates" signs B's own delegations (from B's voting
  account) and, for every live voice B carries, one relay per delegate of B, from B's wallet, with
  the carried delegation's hash as `authority`.
- **Same split.** A relay keeps the carried delegation's domain; its cap per quest is the carried
  cap × B's share for that delegate. If B gives C 70 % and D 30 %, each carried voice goes to C at
  70 % and to D at 30 % of its cap.
- **One signature per chain** (`metamask-delegation.md`): carrying 3 voices with 2 delegates, a
  save asks for 2 + 6 signatures, each relay then published like a delegation.
- **A changed split re-signs the relays.** Saving new shares revokes B's changed relays
  (`disableDelegation` from B's wallet, one transaction per relay batch) beside its own changed
  delegations, then signs the new ones.
- **A voice received later** appears in "Voices I carry" with "Pass on to my delegates" (one
  signature per delegate of B, at B's current shares). Until B signs, B carries it and can cast it.
  No button when B has no delegate.
- **Cycles are refused**: a relay to the voice's owner or to anyone already in its chain.
- **No expiry field** in v0.1: revocation is the way out (user, 2026-12-06); ADR 0012 keeps the
  option for later.

## Alternatives considered

- **A relay screen per carried voice**: B choosing a delegate per voice. The user wants B's
  delegation to carry everything it holds.
- **Every carried voice to every delegate at full cap**: the first delegate to cast takes the use
  and the others lose it on that quest; it ignores B's shares.
- **Passing on new voices automatically**: impossible, each relay needs B's signature.
- **A global banner for voices to pass on**: kept to the voice's own row.

## Consequences

- A save's signature count grows with the voices B carries; the editor says how many before
  signing.
- Relays live on B's wallet as delegator, so revoking one is a wallet transaction, not a voting
  account user operation.
- A carried voice that B passes on stays castable by B until C casts it on a quest (shared use,
  ADR 0012).
