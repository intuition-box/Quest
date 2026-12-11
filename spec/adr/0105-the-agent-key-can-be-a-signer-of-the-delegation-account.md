# 0105 — The agent key can be a signer of the delegation account

**Status:** Accepted (user, 2026-12-11: "make the agent a full signer for the delegation account")
**Date:** 2026-12-11
**Details:** `packages/core/src/delegation/manager-recovery.ts` (`addAgentSigner`);
`apps/web/src/delegation/use-manager-security.ts` (`addAgent`);
`apps/web/src/profile/control-dashboard.tsx`, `control-view.ts`; the skill's
`operations/quest-delegation.md`
**Follows:** 0032 (the delegation account is a multisig of threshold 1), 0081 (removing a key),
0094 (what a removed key signed), 0101-0104 (the agent)

## Context

With ADRs 0101-0102 a member's agent acts as their wallet (stake, create) inside limits. The user
also wants the agent to relay the voices the member carries, to give and revoke delegations, and
to cast carried voices, while the member is away.

Giving, changing and relaying a delegation are off-chain signatures checked by the delegation
account's ERC-1271, which only knows its signers. A scoped delegation from the account to the
agent key would cover casting and revoking only; relays would still need the member's browser.
The user chose the full signer.

## Decision

- The agent key becomes **one more signer** of the delegation account, as a browser key is. No
  contract change.
- The member adds it from the **Delegation account** card, section "Your agent", shown once an
  agent is set up: "Add my agent as a signer", asked twice, with what a signer can do said before
  the wallet is asked. The wallet signs the account's `addSigner(agent)`; this browser's key
  submits it (no wallet transaction).
- Nothing is sent for an agent key that already signs, that is the wallet, that has code (the
  multisig refuses it: the agent key stays a plain key, never upgraded), or when the browser key
  cannot pay.
- "Remove my agent as a signer" in the same place is the removal of a lost key (ADR 0081): what
  the agent signed stops counting and is re-signed as ADR 0094 says.
- The profile tells the agent from the browser keys by the agent key of the setup it keeps: the
  agent is not counted in "browser keys", is not listed in the browser account's keys, and shows
  as "your agent" among the signers and in the control band.

## Consequences

- As for a browser key (ADR 0036): a signer of a 1-of-N multisig can do everything the account
  can, **including adding and removing signers**. A leaked agent key can spend the member's
  whole voting budget as own votes (no cap, no window), misdirect the voices they carry, sign
  delegations to anyone, and take the account over. It cannot withdraw, cannot touch
  the voting account, and deposits only land for the owners' wallets. The wallet's answer stays
  "revoke everything".
- The agent's holder is the member's own machine (OWS). The card says to add only an agent the
  member runs.
- A browser that does not keep the agent's setup (another device) sees the agent as "another
  device" among the browser keys. To improve: read the agent key from the chain or publish it.
- The publisher accepts a requester that is a signer of the delegator account, named by a cookie
  that is not a proof (existing weakness, not new): an agent publishing through it relies on the
  same check.
- Not yet run on testnet 13579 with a real wallet (rule for flows that send transactions).

## Alternatives considered

- **A scoped delegation from the delegation account to the agent key** (`redeemDelegations` and
  `disableDelegation` on the DelegationManager only): no takeover, an expiry, but no relays and no
  new delegations. Kept as a possible second mode; the nesting is not tested here.
- **The agent proposes, the browser signs.** Safe, but the member must be there.
- **A custom account** telling "may sign delegations" from "may change signers". New contract
  work and review.
