# 0066 — The PR #21 review fixes stack on PR #35

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08

## Context

Jeremie's review of PR #21 (`dev` → `main`, 2026-12-08) lists ten findings. Finding 1 (a
one-quest delegation usable on any quest) is fixed by PR #31, merged into `dev`, and its enforcer
is redeployed on 13579 at `0xEF4bf8cD70729BD1121011D25b58830fD52328C6`, which reaches `dev` with
PR #35. Findings 2-10 sit in files PR #35 (`feat/delegation-account`) rewrites for the delegation
account model (`delegate-vote.ts`, `published-delegations.ts`, publication, resolution), and PR
#35 merges into `dev` first.

## Decision

- The fixes for findings 2-10 are made on `fix/pr21-review`, branched from
  `feat/delegation-account`, so they apply to the code that ships and do not conflict with PR #35.
- Its PR targets `dev` once PR #35 has merged.
- Each finding is checked on the delegation account-model path and on any deprecated wallet path today's
  hooks still use (ADR 0047).
- Finding 1 is not touched.

## Alternatives

- Branch from `dev`: the fixes would land in code PR #35 replaces, and conflict with it.

## Consequences

- `fix/pr21-review` waits on PR #35; a change to PR #35 before it merges is rebased under it.
