# Profile dashboard: who controls what

**Status:** decided (user, 2026-12-09), being built. ADRs 0080-0083, 0085.

The top of the profile page shows the wallet's accounts as cards, with the arrows that say who
controls whom. Each card holds the settings of the object it stands for. The page below keeps
"My delegates", "Voices I carry" and "History" as they are, and the setup at the top while the
wallet is not set up. It replaces the "Voting account" card and its "Security" section
(ADR 0070); every action they held moves to the card of the object it acts on.

Source: the 2026-12-09 meeting with Jeremie and his diagram (EOA, browser account and agent account
above a "control" band; voting account, "delegate", delegation account below).

## Layout

```
  Wallet (EOA)        Browser account        Agent account (greyed)
        │  │                 │                       ┆
  ──────┴──┴──── control ────┴───────────────────────┴───────
        ▼                    ▼
  Voting account ──delegate──▶ Delegation account
```

- Wallet → voting account: owner. Wallet → delegation account: signer. Browser account →
  delegation account: signer (one or more keys). Agent → delegation account: dashed, not built.
- Voting account → delegation account: the manager link ("delegate").
- The diagram stops at the delegation account: the delegates are listed in its card.
- On a narrow screen the cards stack in the same order: wallet, browser account, agent, voting
  account, delegation account.

## Cards

A card shows its figures, in the style of the onboarding's delegate cards
(`components/onboarding/DelegateCard.tsx`); "Manage" opens its settings in a modal (ADR 0082). One
modal is open at a time. No divider separates a card's footer ("Manage", "Add") from its body (user, 2026-12-09). Every modal reads the same way (ADR 0087): the card's note, "Details" as a
label/value list, one section per group of actions, then a red "Danger zone" where an action cannot
be undone.

| Card | On the card | In its modal |
|---|---|---|
| Wallet | its name, its address | Details: name, address (explorer link); no setting |
| Voting account | TRUST held, casts covered, low-budget warning | Details: address, budget, per quest, casts left; "Top up"; "Withdraw" |
| Delegation account | delegations given, voices "N passed on · M you cast yourself", its address | Details: address, signers, threshold "1 of N"; "Go to" "My delegates" and "Voices I carry"; Danger zone: revoke everything |
| Browser account | this browser's key (present or missing), its gas | "Add this browser" (the recovery, ADR 0088) first when this browser has no working key: one-sentence alert, the other keys behind "Also remove a key", the re-sign list only when something is to re-sign; Details: this browser's key, its gas, keys; "Top up" the key's gas; "Browser keys": every key of the delegation account, this browser's marked, "Declare lost" on another device's key (ADR 0081); Danger zone: "Remove this browser's key" (ADR 0083) |
| Agent account | greyed, "Add" disabled | none; "Coming soon" on hover and focus |

- "N passed on · M you cast yourself": of the voices the wallet carries, N have a live relay to its
  delegates and M do not. Keeping a voice and casting it yourself is a choice, not a fault: the
  figure is neutral.
- "Revoke everything" sits on the delegation account card: it cuts the manager link, the
  "delegate" arrow. Its copy says when to use it (the wallet no longer knows who controls the
  delegation account); a stolen browser key is answered by "Declare lost".

## A wallet not set up

The setup sequence (ADRs 0065, 0070) stays at the top of the page, in a card titled "Setup"
(`AccountSetup`, formerly `VotingAccountSetup`; renamed by the user on 2026-12-09). The diagram shows below it with
the accounts not yet created drawn dashed, "Not set up"; each card fills as its step lands.

## Done when

- The cards and arrows render for a set-up wallet, a wallet not set up, a browser with no key and a
  delegation account that was taken over, each with a component test.
- Every action of the former "Voting account" and "Security" sections is reachable from a card.
- "Declare lost" removes another device's key and offers the re-signing (ADR 0081), with a service
  test, then a testnet check on two devices.
- "Remove this browser's key" removes it, sends its gas back to the wallet and forgets it
  (ADR 0083), with a service test, then a testnet check.
- A recovery from a removed key still held sends its gas back to the wallet first (ADR 0085), with
  a service and a hook test.
