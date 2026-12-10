# 0088 — A browser without a key is added, not recovered

**Status:** Accepted (user, 2026-12-09)
**Date:** 2026-12-09
**Details:** `apps/quest/app/components/profile/ManagerSecurity.tsx` (`Recovery`, `BrowserKeys`), `ControlDashboard.tsx`; `spec/plan/profile-dashboard.md` ("Cards")

## Context

The recovery form (ADRs 0051, 0055, 0057, 0070, 0081, 0083, 0085) shows in the browser account's
modal (ADR 0087) and in the vote page's setup dialog when this browser holds no working key. Seen
on screen, the user found it confusing:

- "This browser's key was removed from your delegation account" reads as if something had just
  happened, when the state may be old.
- "Recovery" and "Recover" do not say what the action does: it adds this browser as a signer.
- "Keys to remove" lists the user's other browser keys, most often valid ones, and invites
  removing one by mistake.
- An empty "Delegations to re-sign" block, a loading line and explanatory hints add noise.

The user asked to clarify by changing and removing text, not by adding.

## Decision

The flow, its order of operations, ADR 0085's gas return, the progress steps, the alert and
status roles, the focus handling and the success line are unchanged. Only its copy and what it
shows change:

1. The modal section "Recovery" becomes "Add this browser"; the submit button "Recover" becomes
   "Add this browser", and "Finish recovery" (a stopped recovery, `pending-key-signer`) becomes
   "Finish adding this browser". The busy label stays the wallet prompt.
2. The alert is one sentence per case: `no-key` "This browser can't sign for you yet.";
   `key-not-signer` "The key saved here no longer signs."; `pending-key-signer` "Adding this
   browser stopped after its new key was added: finish it." The browser account card's note
   says "add it" instead of "recover it".
3. The other keys sit behind a collapsed disclosure, "Also remove a key" (a button with
   `aria-expanded`); its hint and checkboxes appear only when opened, none ticked. A key ticked
   then folded away is not removed: only the keys shown are sent.
4. "Delegations to re-sign" is not rendered when there is nothing to re-sign, nor while the list
   is read; a read error still shows. "Declare lost" (ADR 0081) keeps its list as it is.
5. The gas field reads "Gas for its key (tTRUST)", with no hint.
6. "Your wallet sends the new key its gas, then signs adding it." becomes "Your wallet confirms
   twice." (not shown when finishing a stopped addition, as before).

Refines ADRs 0051, 0057 and 0087.

## Alternatives considered

- **Keep "Recovery" and explain it in a longer alert**: the user asked for less text, not more.
- **A native `<details>` for "Also remove a key"**: its closed content stays in the DOM and is
  read by tests as present; a button with `aria-expanded`, as on the delegate cards, renders the
  keys only when opened.
- **Keep the ticks of a folded list**: a removal the user can no longer see would be sent.

## Consequences

- The form names what it does; the common case, a new browser, reads as adding one.
- Removing another key takes one more click, so a valid key is not removed by mistake.
- The internal names (`Recovery`, `recover`, `needsRecovery`) and the success line
  ("Recovered: …") are unchanged; other screens' mentions of "a recovery" (the removal of this
  browser's key, ADR 0083) are unchanged.
