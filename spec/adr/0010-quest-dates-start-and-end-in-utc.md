# 0010 — Quest dates start and end in UTC

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`, "Quest window"; resolves ADR 0002's open instant

## Context

The schedule form picks two calendar days, `Starts on` and `Ends on`, the end day inclusive
("Entries close at the end of this day"). Today the app reads them as whole days in the
visitor's timezone: the start is local midnight of the first day, the end the last millisecond
of the last day, and a quest is ongoing while `start ≤ now ≤ end`. A timestamp atom is one
instant for everyone, so ADR 0002 has to say which instants a day maps to. The enforcer
compares seconds, inclusively: `start + 3 days ≤ now ≤ end − 1 day`.

## Decision

- `starts_on` is 00:00:00 UTC of the start day.
- `ends_on` is 23:59:59 UTC of the end day: the last whole second of the session, inclusive,
  as today's `end` is the last instant of the last day.
- The app reads an `ends_on` timestamp `t` as the instant `t` seconds + 999 ms, the same
  shape as today's end (`…T23:59:59.999Z`), so its `now ≤ end` test and its day counts keep
  working.
- The app shows the dates of a timestamp-dated quest as UTC days, on the quest cards and the
  quest details page, so every visitor sees the days the admin picked. Quests with IPFS dates
  keep their local-day display. User decision, 2026-12-06.
- With the offsets of ADR 0005, delegates may vote from 00:00:00 UTC on the fourth day to
  23:59:59 UTC on the day before the last.

## Alternatives considered

- **`ends_on` at the next midnight**: the inclusive checks would count the first second of the
  day after; the app would show that day as the end.
- **The admin's local midnight**: the instants would depend on who scheduled.

## Consequences

- Quests scheduled with IPFS dates keep their local-day reading and display, unchanged.
- Formatted in local time, a timestamp quest's end would show the next day east of UTC (in
  Paris, 00:59:59 the next day); formatting in UTC avoids it. The countdowns and the status
  still compare instants.
