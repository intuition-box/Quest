# 0034 — Onboarding and the delegate picker with the delegation account

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Amends:** 0021 (the delegate signal is hidden from the picker for now), 0015 ("My delegates")
**Details:** `spec/plan/delegation-account.md`, `spec/brainstorm/delegate-picker-signals.md`, `spec/brainstorm/onboarding.md`

## Context

The brief of 2026-12-08 makes delegation mandatory before using the service, adds a free search
and Atlas-based suggestions to the delegate picker, and asks for a special path for members who
receive voices. ADR 0032 adds the delegation account to the setup. The onboarding gate built on
`feat/onboarding` (not on `dev`) blocks the whole app on the first wallet connection until the
wallet has live delegations.

## Decision

- **Quest pages stay readable** during onboarding, behind a banner "Connect and set up your
  account to vote". The blocking setup opens on any action: vote, delegate, submit.
- **The setup steps** are those of `spec/plan/delegation-account.md` "Setup", in #27's step
  list; the budget and the gas float are typed by the user.
- **One more screen for carriers**: when the wallet carries at least one voice, it chooses between
  voting itself and passing the voices on, with the split.
- **The picker**:
  - a free search field, among members only;
  - suggestions keep their order: members first, then participants by participation;
  - per delegate: the voices it carries now (to find active delegates), and its Atlas
    attestations "interacted with", "collaborates with" and "follows", each counted once per
    attester holding a FOR position, read from the Intuition graph;
  - a link to its Atlas profile;
  - the signal on the last 5 ended quests (ADR 0021) is hidden until the participation history
    and vote direction come, about 1 to 2 months out.
- **Atlas membership**: a participant who is not a member sees "Apply on Atlas to become a
  member" with the link, in the picker and on its profile. Atlas is the source of truth on who
  belongs to the Intuition.box DAO.

The Atlas predicate atoms, identical on 13579 and 1155 (Atlas `src/lib/attestations/definitions.ts`,
checked on both indexers 2026-12-08):

| Attestation | Predicate | term_id |
| --- | --- | --- |
| interacted with | `(attester, interacted with, delegate)` | `0x6e4659631eae2d115a8d2a557a1705dead1b0d8e8987b5f7a0f567d8cc676b8a` |
| collaborates with | `(attester, collaborates with, delegate)` | `0x314e6d36910ee516b9fc5f20470b0bca0e36137f5dbcb38e30356fc5396cccdc` |
| follows | `(I, follow, delegate)`, one shared triple | `0xffd07650dc7ab341184362461ebf52144bf8bcac5a19ef714571de15f1319260` |

## Alternatives considered

- **The whole app blocked** until setup (the `feat/onboarding` gate): a newcomer sees nothing of
  the service before signing.
- **Trust counts and the Governance skill** (Jeremie's brainstorm): not useful to the user.
- **Ordering suggestions by voices carried**: participation already ranks activity.
- **ENS and TNS search**: later.

## Consequences

- `feat/onboarding` is rebased onto the delegation-account branch and changed to this ADR.
- The `I` atom of the "follows" triple is read from Atlas's configuration before the picker is
  built.
