# 0050 - The app reads a quest's session and each voice's cast flag from QuestScope

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** step 3 (task B of the MVP plan); spec ch. 5.4 ("the app shows the windows from
the on-chain schedule"), ADR 0042, 0043, 0049

## Context

Spec ch. 5.4 makes `QuestScope` the source of each quest's session: the admin writes
`setSchedule(quest, start, end)`, delegations open `DELEGATION_DELAY` after the start, and
each voice carries a cast flag per quest (ADR 0042). The app must show the windows, tell a
delegate which carried voices it may still cast, and let the one on-chain admin write a schedule
(ADR 0049). The contract's final names are written by a parallel task; the app cannot wait for
them to build its services.

## Decision

- **One ABI module.** `lib/delegation/quest-scope-abi.ts` holds every `QuestScope` signature
  the app uses (the five-argument constructor, `setSchedule`, `DELEGATION_DELAY`, `BEST_OF_ID`,
  `COLLECTION_ID`, `owner`, the schedule and cast-flag views, `ScheduleSet`, `VoiceCast`) and
  every error the contract and its `Ownable2Step` revert with, copied from the contract as
  merged from `feat/quest-scope-mvp` (59d2a474, ADR 0061). Any later change is a one-file change.
- **Every revert reads as a cause.** `revert-messages.ts` decodes a revert (`decodeRevert`, the
  error with its arguments, for logs and tests) and maps it to the sentence the user reads
  (`revertMessage`), as `wallet-errors.ts` does for wallet failures: every `QuestScope` error,
  the enforcer reasons a delegated vote meets, and the framework and vault errors with a cause
  the user can act on. Dates are written in UTC (`Delegated votes open on Dec 9, 2026, 14:00
  UTC.`). A failed preflight carries both: `{ ok: false, reason, message }`, the reason itself
  as the message when nothing better is known.
- **Reads, as values.** `readQuestSchedule` returns `unscheduled` (no schedule stored) or
  `scheduled` with `start`, `end` and `delegationOpensAt = start + DELEGATION_DELAY`, the delay
  read from the contract, never from configuration. `sessionWindow(schedule, now)` maps `now`
  onto spec ch. 5.4's table with the contract's own bounds: `before-start`, `own-voices`,
  `delegation-window` (`start + delay <= now <= end`), `ended`. `readCastFlags` reads the flag of
  each wallet under the canonical `DelegationManager`. `voiceCastability` says whether a delegate
  may still cast a voice, or why not: `unscheduled`, `before-window`, `ended`, `already-cast`.
- **`now` is the chain's.** The hook reads the latest block's timestamp, not the browser clock:
  the caveat compares with `block.timestamp`, and the app counts days in the visitor's timezone
  (ADR 0043).
- **Writing a schedule.** `scheduleBounds(startsOn, endsOn)` turns the admin's two days into
  00:00:00 UTC and 23:59:59 UTC. `checkNewSchedule` refuses, before the popup, what the contract
  would revert: no delegation window (`end <= start + delay`) and a rewrite once the stored
  schedule's start has passed (`ScheduleLocked`). `buildSetScheduleCall` encodes the call;
  `useSetSchedule` offers it only to the contract's `owner()`, simulates it, then sends it.
- **Not deployed is a state.** While no manifest exists (ADR 0033), both hooks report
  `not-deployed` and read nothing.

## Alternatives considered

- **Compute the windows from the `starts_on`/`ends_on` triples** - what the app shows could
  differ from what the chain enforces (timezone, a schedule never written on chain).
- **Read the cast flag from `VoiceCast` events** - needs a log scan per quest; the view is one
  call per voice.
- **Wait for the contract before writing the services** - the step would not fit the deadline.

## Consequences

**Positive:**
- The UI can show the windows and each carried voice's state from the chain alone.
- The admin's on-chain scheduling fails before the popup with the cause in words.

**Negative:**
- A later change of the contract's names makes every read revert; the fork test deploys the
  compiled contract with this ABI and is the check.
- One read per carried voice and quest for the cast flags.

**Neutral (worth knowing):**
- Wiring `useSetSchedule` into the schedule page next to `scheduleQuest` (spec ch. 5.7) and the
  window indicator are UI work, outside this task.

## References

- Spec: `spec-liquid-voting.md` ch. 5.4, 5.5, 5.7
- Code: `apps/quest/app/lib/delegation/quest-scope-abi.ts`, `revert-messages.ts`, `quest-schedule.ts`,
  `lib/hooks/useQuestSession.ts`, `lib/hooks/useSetSchedule.ts`
- Related ADR: 0033, 0042, 0043, 0048, 0049, 0061
