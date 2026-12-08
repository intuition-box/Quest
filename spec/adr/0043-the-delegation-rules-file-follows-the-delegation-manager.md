# 0043 — The delegation rules file follows the delegation manager

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `.claude/rules/metamask-delegation.md` (local); ADRs 0032-0039

## Context

The agents' rules file `.claude/rules/metamask-delegation.md` still described the model before the
delegation manager: delegations from the voting account to a delegate's wallet, no user
operations, user operations and bundlers out of scope. ADRs 0032-0039 changed all three, so the
file contradicted the work it governs. A rule changes only with the user's consent and an ADR
(`.claude/rules/00-INDEX.md`).

## Decision

The rules file is rewritten to ADRs 0032-0039:

- the chain: the voting account, the manager link, the delegation manager, delegations and relays
  from DM to DM, the delegate link;
- the browser key, a signer of the DM, submits the DM's user operations to the EntryPoint itself
  with zero fees; no bundler and no paymaster;
- own votes run through the manager link;
- revocation is native; revoke everything disables the manager link; `enableDelegation` is never
  called.

## Consequences

- Reviewers and verifiers judge step 4 against the current model.
- The out-of-scope list keeps bundlers, paymasters, relayers and session keys beyond the browser
  key.
