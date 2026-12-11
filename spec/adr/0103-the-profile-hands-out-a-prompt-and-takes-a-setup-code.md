# 0103 — The profile hands out a prompt, and takes a setup code back

**Status:** Accepted (user, 2026-12-10)
**Date:** 2026-12-10
**Details:** `apps/web/src/profile/agent-account.tsx`, `agent-prompt.ts`, `use-agent-account.ts`,
`control-dashboard.tsx`; `packages/core/src/delegation/agent-store.ts`; the skill's
`operations/agent-setup-quest.md`
**Follows:** 0080 (the profile's cards), 0101, 0102
**Amended by:** 0104 (the codes are handed over without pasting; pasting is the fallback)

## Context

The upgrade of the wallet and the ceilings are signed in a terminal, with the member's key held
by OWS, never by the agent. The profile cannot do that part. The user asked that the profile
guide the member by giving them the prompt to paste, naming the skill (the fork
`intuition-box/dao-agent-skill`) and the context it needs.

## Decision

- The "Agent" card of the profile is live. Without an agent it shows two steps:
  1. **A prompt to copy** into the member's coding agent. It names the skill's repository, the
     operation to follow, the network, the wallet and its agent delegation account, and says never to ask
     for a private key. The skill derives the agent delegation account itself and stops if it differs.
  2. **A field for the setup code** the skill prints at the end.
- Once the code is accepted, the card shows the agent key, the agent delegation account and each ceiling,
  and a form of limits per kind of action. Signing gives a **link code** with a second prompt to
  copy: the member pastes it to the agent after each change.
- The two codes are text: `quest-agent-setup.v1.<base64url>` and `quest-agent-link.v1.<base64url>`
  (JSON: version, chain, wallet, agent key, agent delegation account, the signed delegations). They hold no
  key. The browser keeps them per chain and wallet; what counts is read from the chain each time
  (disabled, spent).
- The app has no server part in this: nothing is published.

- The profile shows the two objects apart, as in the diagram of the decision: the **Agent** card
  (its key, the limits in force, the link code, stop and remove) in the top row, and the **Agent
  delegation account** card (its address, its owner, the ceilings) under it, in the row of the
  accounts. Pointing at either lights the other and the wallet.

## Alternatives considered

- **Publish the links for the agent to fetch**: one step less for the member, but a new published
  record and its trust questions. The user chose pasting.
- **Do the upgrade in the browser**: wallets do not let a page sign an EIP-7702 authorization for
  an arbitrary contract.

## Consequences

- Another browser does not know the agent until the setup code is pasted there again (the skill
  prints it again with `setup-code`).
- The agent does not learn a change of limits by itself. A link the member disabled is refused on
  chain whatever the agent holds.
- While the fork's `main` does not hold the setup, the prompt names the branch.
