# 0056 — The fork confirms both setup popup savers

**Status:** Accepted (Claude, 2026-12-08; reported to the user)
**Date:** 2026-12-08
**Details:** `apps/quest/app/lib/delegation/delegation-account.fork.test.ts`, `account-setup.ts`; ADR 0045

## Context

ADR 0045 kept each popup saver of the setup only once a fork test showed it works: the float sent
before `addSigner`, and the DA deployed by the `addSigner` user operation's `initCode`.

## Decision

Both savers are on by default (`DEFAULT_SETUP_OPTIONS`). The fork suite ran all four combinations
on fresh wallets of a 13579 fork, each to a complete setup:

| Float first | Deploy by initCode | Popups for a fresh wallet |
|---|---|---|
| no | no | 8 |
| yes | no | 7 |
| no | yes | 7 |
| yes | yes | 6 |

`SimpleFactory.deploy` returns the deployed address to the EntryPoint, so the `initCode` path
passes its check. The `initCode` verification used 225-228k gas of its 1,000,000 limit.

## Consequences

- A new browser on a finished setup also sends the key's float before the key is added.
