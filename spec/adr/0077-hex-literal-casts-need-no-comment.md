# 0077 — Hex literal casts need no comment

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `.claude/rules/code.md` (TypeScript); step 4 verifier runs of 2026-12-08

## Context

`code.md` asks every `as` cast to carry a one-line comment saying why it is safe. The step 4 tests
hold about a hundred casts of hex literals (`'0x01' as Hex`, `` `0x${n}` as Hex ``) used as fixture
values. A comment on each would repeat "a literal hex string" a hundred times and tell a reader
nothing; the step 4 verifier failed twice on them.

## Decision

A cast of a hex string literal or template literal to `Hex`, `Address` or `` `0x${string}` `` needs
no comment. Every other cast keeps the one-line comment saying why it is safe.

## Alternatives considered

- **Comment each one**: about a hundred comments that say the same thing.
- **Typed fixture constants** (a helper returning `Hex`): moves the cast into one place but rewrites
  every test for no gain in safety.

## Consequences

- `code.md` states the exemption next to the cast rule.
- Verifiers count only non-literal casts.
