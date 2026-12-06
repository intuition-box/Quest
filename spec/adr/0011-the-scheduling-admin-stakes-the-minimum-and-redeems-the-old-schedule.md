# 0011 — The scheduling admin stakes the minimum and redeems the old schedule

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`, "Quest window"; `apps/quest/app/lib/quest/schedule.ts`

## Context

A schedule triple counts only while a listed admin holds shares on it (ADRs 0002, 0005).
Creating a triple at the bare `getTripleCost()` leaves its creator no shares: on the testnet
vault `0x2Ece…AB91`, `previewTripleCreate` returns 0 shares for the cost and for the cost plus
1 wei, and 9.9e14 shares for the cost plus 1e15 wei (read 2026-12-06). A triple that already
exists needs a separate deposit. Rescheduling would otherwise leave two schedules held, and the
enforcer accepts either. The user decided on 2026-12-06 that a reschedule removes the old one.

## Decision

- Scheduling creates the missing timestamp atoms and schedule triples at bare cost, as before,
  then deposits FOR, in one `depositBatch`, on each of the two schedule triples the admin holds
  no shares on, whether new or reused.
- Each deposit is `getGeneralConfig().minDeposit`, read live: the smallest direct deposit the
  vault takes, and it mints shares (1e15 wei, 0.001 tTRUST, on testnet on 2026-12-06).
- The same action redeems, with one `redeemBatch` of every share, the admin's shares on the
  quest's earlier `starts_on` and `ends_on` triples. The indexer lists the candidates; each is
  checked on chain (`triple()` subject and predicate, `getShares` on the default curve) before
  it is redeemed. The new schedule is written first and the old one redeemed last.
- The app reads a timestamp schedule as the enforcer does: held by an admin of
  `VITE_QUEST_ADMINS`. When admins hold several, it shows the latest instant.
- Only the scheduling admin's own shares are redeemed. Another admin's earlier schedule may
  stay valid for the enforcer until that admin redeems it; the app shows the latest instant.
  User decision, 2026-12-06.
- The seed script follows the same plan (`planDateSchedule`).

## Alternatives considered

- **Stake at creation** (`assets = tripleCost + minDeposit`): one transaction fewer on fresh
  triples, but reused triples still need a deposit, and the creation path skips the vault's
  minimum-deposit check; two paths instead of one.
- **A larger stake**: the enforcer only tests `shares > 0`; more TRUST adds nothing.
- **Leave the old schedule held**: two windows would be valid for delegates.

## Consequences

- Scheduling takes up to four transactions: atoms, triples, deposits, redemption.
- Each scheduled quest locks 2 × `minDeposit` of the admin's TRUST until it is rescheduled.
- A failure between the deposits and the redemption leaves both schedules held; running the
  schedule again redeems the old one.
- The seed's test data puts quest 1 from three days ago to two days ahead (UTC), inside its
  delegation window on the day it runs, and quest 2 right after it.
- The schedule form lists proposals only: the app has no reschedule screen for now. The
  service and the seed reschedule.
