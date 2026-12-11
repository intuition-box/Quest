# 0051 — A lost browser key is replaced in the same delegation account

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-account.md` ("Delegate, relay, revoke"); ADRs 0032, 0036, 0039

## Context

A user loses the browser key of its DA: the browser storage is cleared, or the user changes
device. The wallet is still a signer of the DA. The plan said "the wallet removes the key from the
DA, adds a new one and signs a new manager link". Disabling the old manager link would stop every
voice delegated to the user at once (ADR 0039), and the delegations the old key signed already
fail once it is no longer a signer (the DA checks ERC-1271 against its current signers).

## Decision

- **The wallet replaces the old key by a new one in the same DA** (`replaceSigner`, a user
  operation the wallet signs), or adds the new key when the old one is unknown to this browser.
- **The manager link is kept**: no new link, no disabled link. The DA and its link do not change,
  so the voices delegated to the user stay live and delegators re-sign nothing.
- **The new key re-signs, with no popup, the delegations and relays the old key had signed**
  (same terms, fresh salt), and the publisher shares them. The old signatures are void and need
  no `disableDelegation`.
- **A key that took the DA over** (the wallet removed) stays the case of ADR 0036: the wallet
  disables the manager link and moves to the next DA version.

## Alternatives considered

- **A new manager link**: cuts every voice delegated to the user (ADR 0039) for no gain, since
  the DA itself is unchanged.

## Consequences

- Recovery costs the wallet one signature and one transaction, plus the key's gas float.
- Two live manager links arise only from a DA move; the tie between them stays open.
