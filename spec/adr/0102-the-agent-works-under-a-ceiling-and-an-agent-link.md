# 0102 — The agent works under a ceiling signed in a terminal and an agent link signed in the profile

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `packages/core/src/delegation/agent-permissions.ts`, `agent-account.fork.test.ts`;
the skill `intuition-box/dao-agent-skill`, `skills/intuition/reference/delegation.md` ("Quest
variant")
**Follows:** 0101

## Context

The wallet must stay the only one that decides what the agent may do, and the member must be able
to change the limits without a terminal.

## Decision

- **Ceiling**, one per kind of action (`positions`: deposit and withdraw; `create`: atoms and
  claims). The wallet, upgraded with EIP-7702, signs it in a terminal with the skill: a
  delegation from the wallet to its agent delegation account, with the skill's limits (the MultiVault only,
  the listed methods, the receiver pinned to the wallet, an optional cap, an expiry) and, last,
  `RedeemerEnforcer` naming the agent key. Default expiry: one year.
- **Agent link**, one per ceiling. The agent delegation account delegates to the agent key under the
  ceiling. It can only tighten: deposits only, a lower cap, a shorter expiry (default 30 days).
  The wallet signs it in the profile; the framework checks the signature through the agent
  account (ERC-1271).
- The agent redeems the pair `[agent link, ceiling]`. The call runs as the wallet: positions and
  identity stay on the wallet.
- **Changing the limits** disables the links in force first, then signs the new ones. A signature
  cancelled in between leaves the agent with less, never with both.
- **Stop the agent** disables its links. **Remove the agent** disables the ceilings (one wallet
  transaction each) and forgets the agent in this browser.
- The profile reads a setup code strictly: any caveat it does not know, a wrong contract, a
  receiver that is not the wallet, a redeemer missing or not last, or a signature that is not the
  wallet's refuses the code, with the reason.
- Testnet 13579 only, for now.

## Alternatives considered

- **The wallet signs each limit directly to the agent key** (the skill's own flow): every change
  goes through the terminal.
- **A browser key signs the agent links**: the limits could change without the wallet; that is
  the custom account set aside in ADR 0101.

## Consequences

- Withdrawals have no cap in the framework's enforcers: with withdrawals allowed, the agent can
  exit any position of the wallet, back to the wallet. The form says so, and the box is unchecked
  by default.
- The cap counts what the agent sends, per link and per ceiling. A new link starts a new count,
  under the ceiling's.
- A change of limits costs, at most: one signature and one transaction to disable, then one
  signature per kind of action. The first time: one transaction to create the agent delegation account.
- The gas refill stays a direct delegation from the wallet to the agent key, as in the skill.
