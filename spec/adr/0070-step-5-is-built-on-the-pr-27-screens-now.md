# 0070 — Step 5 is built on the #27 screens now

**Status:** Accepted (user, 2026-12-08)
**Date:** 2026-12-08
**Details:** `spec/plan/delegation-account.md` ("Steps", row 5); ADRs 0034, 0040, 0042, 0047, 0051-0061, 0065
**Supersedes:** ADR 0064 on one point: step 5 no longer waits on Jeremie's answer about PR #32

## Context

Step 4 delivered the delegation account's services. Step 5 connects them to the screens. ADR 0064
had step 5's scope wait on Jeremie's answer about PR #32, whose UI was to be ported or not. The
deadline is 2026-12-10 and the screens of PR #27 already sit in the branch: the voting account
card, "My delegates", "Voices I carry", the vote's operations panel and the carried voices.

## Decision

1. **Step 5 is built now on the #27 screens in this branch** (`VotingAccountSetup.tsx`,
   `MyDelegates.tsx`, `VoicesICarry.tsx`, `PendingOperationsPanel.tsx`, `CarriedVoices.tsx`,
   `VotingPageView.tsx`), and the hooks switch to the step 4 services. It does not wait for
   Jeremie's answer on PR #32 and copies none of PR #32's code.
2. **The delegate picker (ADR 0034) is not built here**: PR #33 covers it.
3. **Security on the voting account card**: a "Security" section lists this browser's key and the
   keys of other devices (`listManagerKeys`); a "Revoke everything" button says what it does
   (every delegation you gave and the voices entrusted to you stop; one wallet popup); a banner
   shows when `detectRecovery` finds a lost key or a taken-over manager and opens the list of
   ADR 0057, each delegation with its delegate and date, where the user ticks what it recognizes
   and only the ticked ones are re-signed.
4. **Own vote**: when the key can vote (`planOwnVote` returns `manager`), the existing Vote
   button sends it with no popup and `PendingOperationsPanel` tracks the operation to
   confirmation. When the key's float is too low, the vote does not fall back to the wallet: the
   app asks the user to top up the key (one wallet popup, the transfer to the key), then the vote
   goes through the key as planned, with no popup for the vote itself. In the other cases (budget
   short, no live manager link, no usable key in this browser) the wallet signs the vote and one
   line says why, for instance "Your voting account holds less than this vote: your wallet signs
   it". A blocked own part (ADR 0052) is not sent and its lines are named. The carrier vote
   (ADR 0059) follows the same rules.
5. **Float**: the account card shows a "Top up key" button (one popup), next to the existing
   `LowBalanceBadge`. The setup's float field is pre-filled with 1 TRUST, editable: on this L3
   it lasts a long time. The budget stays typed by the user.
6. **The deprecated wallet-model paths (ADR 0047) are removed at the end**, in separate commits,
   once every screen runs on the new hooks; if time runs out, they stay and the report says so.

The setup runs in one guided sequence at the first action (ADR 0042) with the 4-popup plan
(`planSetup`, `DEFAULT_SETUP_OPTIONS`, ADR 0065), each step labelled with who acts (a wallet
popup or the browser key) and resumable after a refresh. Publication uses the v2 payload
(`/resources/publish-delegation`, version 2). Two findings of the PR #21 review are fixed here:
a save that fails halfway re-reads the chain and shows what was done, what is left and a retry
(finding 5), and "My delegates" no longer repeats row keys (finding 10).

## Alternatives considered

- **Wait for Jeremie's answer on PR #32 (ADR 0064)**: step 5 would miss the 2026-12-10 deadline.
- **Fall back to the wallet when the float is low**: the vote would cost a popup every time the
  key runs dry, while a top-up costs one popup and keeps the next votes popup-free.

## Consequences

- The report to Jeremie (ADR 0064) still lays the two designs side by side; step 5's UI is ours.
- `useVotingAccount` and `useBrowserKey` (ADR 0028) give way to hooks on the delegation account.
