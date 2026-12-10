# 0033 — The manager link, and own votes through the delegation account

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Supersedes in part:** 0012 (owners vote directly from the wallet: they now vote through their delegation account, the wallet as fallback)
**Amends:** 0004 (one use per delegation and quest does not apply to the manager link), 0005 (`QuestVoteEnforcer` checks)
**Details:** `spec/plan/delegation-account.md`, `contracts/src/QuestVoteEnforcer.sol`

## Context

ADR 0032 puts a delegation account (DA) between the voting account (VA) and the delegates: every
chain starts with the same link, VA to DA. `QuestVoteEnforcer` flags each link once per quest
(ADR 0004), so the first delegate to vote on a quest would flag that shared link and every other
delegate of the same owner would revert `DelegationAlreadyUsed` on it. The brief also asks for
popup-free voting, and the owner's own votes cost a wallet popup each (ADR 0012).

## Decision

- **A manager link kind.** Its terms add the DA's address to the wallet, the domain and the cap.
  The enforcer accepts it only when the link's delegator is the wallet's voting account, which it
  recomputes from the wallet (SimpleFactory, salt, implementation), so a browser key cannot sign
  a manager link for itself.
- **No use flag on the manager link.** The once-per-quest rule stays on every delegation and
  relay the DA signs.
- **Its cap is the owner's total per quest**, bounding each execution through it. Delegations keep
  their own caps.
- **Own votes go through the DA.** When the redeemer is the DA the manager link names, the chain
  is the owner's own vote: deposits only, `receiver = wallet`, domain checked; no window, no use
  flag, no cap. The browser key sends it with no popup, paid from the budget.
- **One budget.** The voting account pays the owner's own votes and the delegates' votes alike;
  the app shows each part.
- **Withdrawing stays on the wallet**, since the voting account only deposits. When the browser
  key cannot vote (no gas, new device, empty budget), the app votes from the wallet and says why.

## Alternatives considered

- **A second enforcer for the manager link**: a second custom enforcer to deploy and review; one
  contract keeps every rule in one place.
- **A cumulative total per quest on the manager link**: needs the enforcer to count spending per
  owner and quest; the per-execution cap and the per-delegation caps bound it already.
- **Own votes from the wallet only** (ADR 0012): one popup per vote.
- **Own votes through the DA in phase 1 only**: limits a copied key further, at the cost of a
  popup in phase 2.
- **Two budgets**, own and delegated: needs per-side accounting in the enforcer.

## Consequences

- The enforcer is redeployed once, with this change and ADR 0031's, and every testnet delegation
  is signed again.
- A copied browser key can vote the whole budget at any time; every deposit lands on the wallet,
  which withdraws it.
- The activity feed, the History and the resolution script stop treating every voting-account
  deposit as delegated: one redeemed by the owner's own DA is the owner's vote.
