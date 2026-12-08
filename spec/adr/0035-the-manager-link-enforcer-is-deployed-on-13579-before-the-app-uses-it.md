# 0035 — The manager-link enforcer is deployed on 13579 before the app uses it

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Amends:** `spec/plan/delegation-manager.md` "Steps" (step 6 moves ahead of steps 4 and 5 for the contract)
**Details:** `apps/quest/deployments/13579.json`, `contracts/SECURITY_REVIEW.md` ("Testnet deployment and stress test")

## Context

The plan put the redeployment of `QuestVoteEnforcer` on 13579 in step 6, after the services and
the UI. Once the enforcer passed its unit tests, the fork suite of the delegation manager and
`contract-reviewer` (2026-12-08), the user asked to deploy it on 13579 at once and to stress the
chain with the ten test wallets on existing quests: delegation chains, revocations and every
attack path, on the real network rather than a fork.

## Decision

- **The enforcer is deployed now.** `0x003f63F50Dc1C1d1FF75345AbC68197502b534Af` on 13579
  (transaction `0x69e4710684ee3fc4527c6161d1c137a3975864bdf71cb2cff4d7720fa2436338`, block
  9657783), owner `0x0478…0F74`, admins `0x0478…0F74` and `0x868f…Daf0`, signed by
  `trust-testing-account1` through OWS. The 13579 manifest points at it; the previous deployment
  `0xc57A…a16D` is retired with the delegations signed against it (ADR 0031).
- **The chain is stress-tested by scripts, not by the app.** The ten test wallets are onboarded on
  the delegation manager by script (voting account, `DEPOSIT` approval, budget, DM with a throwaway
  browser key, the key's gas float, the manager link) with a test-only DM salt; the app's setup
  comes with step 4.
- **Step 6 keeps the rest.** The predicate atoms, `scripts/e2e-testnet.ts` against the app's
  services, and the final Blockscout check stay in step 6.

## Alternatives considered

- **Deploy in step 6 as planned**: the chain would first meet the real network through the app,
  mixing contract and app faults.

## Consequences

- The app on 13579 now reads an enforcer its current code does not drive: the voting-account flow
  of `dev` signs 96-byte delegations from the voting account, which still pass, but nothing in the
  app builds a manager link until step 4.
- The DMs the stress test deployed use the test salt. If step 4 fixes another salt, the app derives
  other DM addresses and these test DMs are left unused.
