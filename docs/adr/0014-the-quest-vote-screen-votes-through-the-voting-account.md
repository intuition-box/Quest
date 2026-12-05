# 0014 - The quest vote screen votes only through the voting account

**Status:** Accepted
**Date:** 2026-12-05
**Triggered by:** task A of `plan-dev.md` (UI seam in `StakeDistribution`, minimal onboarding);
user decision of 2026-12-05

## Context

`StakeDistribution` serves six screens: the quest vote page, the quest overview preview, the
proposals page, a proposal's support box, the members page and the vote list. Only the quest
vote page is a vote on entries in the sense of the spec; `QuestScope` will later refuse
anything else through a delegation. A quest vote that bypasses the voting account emits no
`RedeemedDelegation`, escapes the caveats every delegate's vote passes, and cannot be locked
(spec ch. 5.2, 5.5). The full tutorial is step 6; the fallback delegate (step 5 of ch. 5.1) is
step 3.

## Decision

- The voting account is mandatory on the quest vote page. A connected wallet without a ready
  voting account cannot vote there: the submit button reads "Set up your voting account to
  vote" and sends focus to the setup card. There is no direct vote from the wallet on that
  page.
- The gate is the pure service `questVoteGate` (`lib/delegation/voting-account.ts`): not
  connected, the account being read, the read failed, a setup step pending, or ready. Only
  ready votes; a failed read offers a retry, never a direct vote. It reads only
  `votingAccountStatus`, built from the wallet connection's own account and client, so the
  gate and the setup card always agree on the wallet; a disabled read (no wallet, no client)
  is `connect` or `unavailable`, never a load.
- `StakeDistribution` takes an optional `votingAccount` (the `useVotingAccount` hook). Only the
  quest vote route (`routes/app+/quest+/$id+/vote.tsx`) passes it. Every other screen keeps
  its direct wallet transactions, untouched.
- On that route, `handleSubmit` sends the existing plan (same computation, same min-deposit
  rule) as one transaction through the voting account and shows it in
  `PendingOperationsPanel` as one step listing every line. A refusal (voting account short of
  TRUST, simulated revert) fails that step with its reason.
- A connected wallet sees a `VotingAccountSetup` card above the list. Before setup it says that
  voting on a quest needs a voting account, set up once, then walks steps 1-4 of ch. 5.1 one
  at a time (create, fund at least 1 TRUST, approve, sign), each with its revert reason on
  failure. Once ready it shows the account address, balance, a top-up form and a warning
  under 1 TRUST.

## Alternatives considered

- **Direct-wallet fallback until the voting account is ready** - the page would vote from the
  wallet as today until setup completes. Rejected by the user on 2026-12-05: a quest vote that
  skips the voting account escapes the caveats and the lock and leaves no `RedeemedDelegation`
  for the resolution script.
- **Route every `StakeDistribution` through the voting account** - member nominations and
  proposal support are not quest votes; `QuestScope` would refuse them through the
  delegation.
- **A separate onboarding page or modal** - more UI than the minimal onboarding this step
  needs; step 6 delivers the tutorial.

## Consequences

**Positive:**
- Every quest vote cast from the app goes through the self-delegation: one wallet
  confirmation per split (G1), one `RedeemedDelegation` per voice.
- No behaviour change on any other screen.

**Negative:**
- A first-time voter signs four onboarding transactions before the first quest vote.
- A position taken on the quest's triples outside the app (or before this change) still sits
  on the wallet; the page can withdraw it through the voting account, whose redemptions pay
  the wallet (ADR 0020).

## Open (for the user)

- Where does the onboarding live in the final tutorial (step 6)?

## References

- Spec: `spec-liquid-voting.md` ch. 5.1, 5.2, 5.5, 5.8
- Code: `apps/quest/app/lib/delegation/voting-account.ts` (`questVoteGate`),
  `apps/quest/app/components/vote/VotingAccountSetup.tsx`, `StakeDistribution.tsx`,
  `apps/quest/app/lib/hooks/useVotingAccount.ts`
- Related ADR: 0011, 0013, 0020
