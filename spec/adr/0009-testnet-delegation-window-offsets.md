# 0009 — Testnet delegation window: opens 10 minutes in, closes 5 minutes before the end

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`

## Context

ADR 0005 makes `DELEGATE_OPENS` and `DELEGATE_CLOSES` immutable: 3 days and 1 day on mainnet,
"minutes on testnet" so a whole quest can be run in one test session. The minutes were left open.

## Decision

The user chose, on 2026-12-06: on testnet 13579, `DELEGATE_OPENS = 600` seconds (10 minutes) and
`DELEGATE_CLOSES = 300` seconds (5 minutes). On mainnet 1155 they stay 259,200 seconds (3 days)
and 86,400 seconds (1 day); the deploy script refuses any other pair on chain 1155.

## Alternatives considered

- **Days on testnet as on mainnet**: a test quest would take a week.
- **Offsets settable after deployment**: a mutable window is one more admin power over votes
  already signed; ADR 0005 keeps them immutable.

## Consequences

- A testnet quest scheduled for 30 minutes has a 15-minute delegation window.
- The two values live in `contracts/.env.example`; the fork suite runs with them.
