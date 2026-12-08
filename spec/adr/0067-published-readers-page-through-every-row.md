# 0067 — The readers of published delegations page through every row

**Status:** Accepted (Claude, 2026-12-08; a fix of a PR #21 finding the user asked to fix, reported to the user)
**Date:** 2026-12-08
**Details:** PR #21 review, finding 3; `apps/quest/app/lib/delegation/published-delegations.ts`

## Context

The readers of published delegations, relays and manager links asked the indexer for the newest
250 rows (the cycle warning's graph for 1000). Publishing is open: anyone can create a triple
`(payload, delegates to, account)` or `(account, has delegation manager, payload)`. 250 newer junk
triples pushed a real publication out of the page read, and the delegate no longer saw the voice.
A row cannot be filtered out by its creator in the query: a row counts when its signer published
it, and the signer is inside the payload.

## Decision

- Every reader pages through every matching row, 250 per page (`limit`, `offset`, ordered by
  `created_at desc, term_id asc`), until a page comes back short. A row seen twice, when a
  publication lands between two pages, is kept once by its term id.
- The cycle warning's graph (`delegationLinks`, `delegationLinksThroughManager`) loses its
  1000-row bound and pages the same way.
- Junk rows still come back, each with its fault (`unreadable`, `not-published-by-signer`, …).

## Alternatives

- **Filter to publisher-held rows in the query:** leaves out every publication a signer made
  itself, which is the path without a Quest publisher.
- **A higher bound:** moves the threshold, does not remove it.
- **A bounded number of pages:** the same push-out at a higher cost.

## Consequences

- The read grows with the junk published to an account. Each junk row costs its creator a triple
  on chain; the reads are indexer queries, no chain call per junk row past the payload decode.
- A row published between two pages can shift a row by one; the term id keeps it once, and a row
  shifted past the end is read on the next refresh.
