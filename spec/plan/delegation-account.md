# Delegation account

Status: decided (user, 2026-12-08), being built: steps 2-3 done, the enforcer deployed on 13579 ahead of steps 4-5 (ADR 0035) and redeployed with the delegate link (ADR 0039). Decisions: ADRs 0032 (the delegation account and
its browser key), 0033 (the manager link in `QuestVoteEnforcer`, own votes through it), 0034
(onboarding and the delegate picker), 0035 (early testnet deployment), 0036 (versioned DAs, the
active DA), 0037 (a taken-over DA keeps its delegators' voices until revoked), 0038 (the automatic
follow), 0039 (a delegation names its delegate's manager link and stops with it), 0040 (hooks with step 5), 0041
(published delegations name the delegate's wallet), 0042 (setup in one sequence), 0043 (the rules
file). Source: the user and Jeremie's brief of 2026-12-08 and the
design session that followed. Builds on [quest-delegation.md](quest-delegation.md); where the two
differ, this plan and its ADRs win.

## Summary

Every wallet gets a **delegation account**: a smart account whose address follows from the
wallet, holds no funds, and is driven by a key the browser keeps. After a one-time setup the owner
delegates, relays, revokes and votes with no wallet popup. The voting account keeps the budget
and still only deposits, always in the wallet's name. Delegations name the delegate's delegation
account, so a delegate relays the voices it carries with no popup either.

```
wallet ─owns─▶ voting account ─manager link─▶ delegation account ─delegation─▶ delegate's DA ─relay─▶ next DA
               (budget, DEPOSIT only)          (wallet + browser key)          (browser key)
```

What the owner still signs in the wallet: the one-time setup, withdrawing or moving a vote (the
voting account only deposits), "revoke everything", and adding or removing a browser key.

## Accounts

| Account | Type | Address | Signers | Holds |
| --- | --- | --- | --- | --- |
| Voting account (VA) | `HybridDeleGator` | from the wallet: SimpleFactory, salt `0x`, owner = wallet (ADR 0012) | the wallet | the delegation budget; approved `DEPOSIT` only on the MultiVault |
| Delegation account (DA) | `MultiSigDeleGator`, threshold 1 | from the wallet: SimpleFactory, versioned salt `keccak256("quest.delegation-manager.v<n>")` (ADR 0036), initial signers `[wallet]` | the wallet (recovery) and one secp256k1 key per browser | nothing |
| Browser key | EOA | random, generated in the browser | itself | a small TRUST float for its gas |

- `MultiSigDeleGatorImpl` is the framework's canonical `0x56a9EdB16a0105eb5a4C54f4C062e2868844f3A7`
  (vendored `mms-smart-accounts-kit` skill); code present on 13579 and 1155 (`cast codesize`,
  2026-12-08).
- The DA's address is known before its owner onboards (v1), so anyone can delegate to a wallet
  that has not set up yet. The active DA of a wallet is the one its live manager link names; with
  none, v1 (ADR 0036).
- The browser key signs alone: delegations and relays (ERC-1271 through the DA), and the DA's
  user operations (revocations, votes), which it submits itself to the EntryPoint (`handleOps`)
  and pays from its float. No server sends anything for the DA.
- The wallet stays a DA signer to add the key of a new browser, replace a lost one and remove a
  copied one (`addSigner`, `replaceSigner`, `removeSigner`).

## Chains

- **Manager link**: VA to the owner's DA, signed once by the wallet (through the VA, ERC-1271).
  Its terms name the owner's wallet, the collection as domain, the owner's total per quest as cap,
  and the DA.
- **Delegate link**: every delegation and relay names the hash of its delegate's live manager link
  (zero if the delegate has not onboarded); once that link is disabled the voice stops (ADR 0039).
- **Delegation**: the owner's DA to a delegate's DA, signed by the browser key, `authority` = the
  manager link's hash. Domain: the collection or one quest (ADR 0031); its own cap per quest.
- **Relay**: a carrier's DA to the next DA, signed by the carrier's browser key, `authority` = the
  parent's hash; may narrow the domain and lower the cap (ADR 0004).
- One signature per delegation or relay; signatures are not batched. Signing is popup-free.
- Redeeming: the leaf DA calls `redeemDelegations` through a user operation its browser key signs
  and submits. Execution runs on the VA (`executeFromExecutor`), a MultiVault deposit with
  `receiver = wallet`.

## `QuestVoteEnforcer` checks (ADR 0033)

Unchanged for every link: one MultiVault deposit (or a batch) with `receiver = wallet`, entries of
the quest, the domain is the collection or the quest (ADR 0031). On top:

| Link | Signed by | Delegated vote | Own vote |
| --- | --- | --- | --- |
| Manager link | the VA only, recomputed from the wallet in the terms | deposits only, default curve, value at most its cap, window open; no use flag | redeemer = the DA its terms name: deposits only, no window, no use flag, no cap |
| Delegation, relay | anyone in the chain | as today: deposits only, default curve, cap, window, one use per link and quest | never reached: an own vote is a chain of one link |

A manager link whose delegator is not the wallet's VA reverts, so a browser key cannot sign one
for itself.

## Flows

### Setup (one time, in the onboarding's step list)

1. Voting account: deploy, approve `DEPOSIT`, fund the budget (as today, ADR 0012).
2. Delegation account: deploy through the SimpleFactory with `[wallet]`, then `addSigner(browser key)`
   signed by the wallet.
3. Send the browser key its gas float, from the wallet.
4. Sign the manager link.

The budget and the gas float are amounts the user types. The whole sequence runs at the first
action (ADR 0042). Two changes save a popup each, kept once the fork confirms them: the float is sent
before `addSigner`, and the DA is deployed by the `addSigner` user operation's `initCode` (ADR 0045).
Two more, on by default since a fresh wallet passed on 13579 in 4 popups (`contracts/SECURITY_REVIEW.md`,
"Setup savers on 13579"): the key deploys the voting account through the SimpleFactory, and the
wallet sends budget and float to the key in one transfer, the key forwarding the budget (ADR 0065).

### Delegate, relay, revoke

- Saving delegates signs one delegation per delegate and carried voice with the browser key, then
  the Quest publisher shares each on Intuition (ADR 0027).
- Revoking one delegation: the DA's `disableDelegation`, a user operation the key signs and sends.
- Revoke everything: the VA disables the manager link (wallet signs), which kills every chain
  through that DA. "Lost or copied key": the wallet replaces the key in the same DA and keeps the
  manager link; the new key re-signs, popup-free, what the old one signed (ADR 0051). If the key took the DA over (removed the wallet), the wallet disables
  the manager link and moves to DA v`n+1`; delegators whose delegation names the old DA see
  "<name> moved to a new account: delegate again" (ADR 0036). By default the delegator's browser key
  follows on its own when the app opens: it disables the old delegation and signs the same one to the
  active DA, no popup; the user can turn this off (ADR 0038).

### Vote

- **Own vote**: the browser key redeems the manager link alone; the VA deposits for the wallet.
  Popup-free, paid from the budget, no window and no cap (ADR 0033).
- **Carried votes**: as today's planner (ADR 0013), redeemed by the delegate's DA through its key.
- **Withdraw or move a vote**: from the wallet, as today; the VA cannot redeem.
- **Fallback**: with no usable key (no gas, new device, empty budget) the app votes from the wallet
  directly and says why.

## Reading and attribution

- `RedeemedDelegation(rootDelegator, redeemer, …)`: the root is the owner's VA; the redeemer is a
  DA. A DA maps to its wallet by the manager link that names it, or by recomputing the DA
  addresses (v1..v`n`) of candidate wallets.
- An execution redeemed by the owner's own DA is the owner's own vote, not a delegated one: the
  activity feed, the History, the "cast by" view and the resolution script count it as the
  owner's (today they treat every VA deposit as delegated, ADR 0020).
- The publisher checks that the account asking to publish is a signer of the delegator DA.

## Ontology

A published delegation, relay or manager link names the delegate's wallet as the triple's object;
a reader checks that the signed delegate is one of that wallet's DAs (ADR 0041).

Two new predicate atoms, created by us, their term ids recorded in each chain's manifest:
`has voting account` and `has delegation manager`. The publisher writes
`(wallet, has voting account, VA)` at setup, and `(wallet, has delegation manager, L)` where `L`
is the atom of the signed manager link (ADR 0053, to confirm with Jeremie). Neither atom existed on 13579 or 1155 on 2026-12-08 (indexer query by
label). Creating them on 1155 needs the user's confirmation in the session.

## Steps

| Step | Content | Check |
| --- | --- | --- |
| 1 | This plan and ADRs 0032-0034 | reviewed by the user |
| 2 | `QuestVoteEnforcer`: the manager link and the own vote | unit and fuzz tests on every new path and revert; `contract-reviewer` |
| 3 | Fork test of the brief: Max hands 5 to 10 delegations to Saulo, who relays them to Z; Z and Saulo vote; Max votes his own | passes on an anvil fork of 13579; blockers listed |
| 4 | Services: DA derivation, setup, key store, signing, user operations sent by the key, attribution (the hooks come with step 5, ADR 0040). Done 2026-12-08: `scripts/e2e-testnet.ts` passes on 13579 (`contracts/SECURITY_REVIEW.md`, "Step 4 testnet run") | vitest at the network boundary; fork tests; `scripts/e2e-testnet.ts` runs the services against 13579. Carried from the enforcer review and the stress test (`contracts/SECURITY_REVIEW.md`): the manager link is built in one place with `delegate == terms.manager`, pinned by a vitest; a vitest of `voting-account.ts` pins the two SDK addresses of `votingAccountOf`; the planners skip or explain entries where the wallet holds the opposite side (`MultiVault_HasCounterStake`); the delegate-link hash is built from the delegate's full manager link (delegator = its voting account, delegate and `manager` = the DA named, not disabled when signing), pinned by a vitest; the move flow never calls `enableDelegation` on an old manager link |
| 5 | UI and hooks (ADR 0040) on the #27 screens, built now (ADR 0070): the setup in one guided sequence, each step labelled wallet popup or browser key, resumable (ADRs 0042, 0065); a Security section on the voting account card (keys, revoke everything, the recovery list of ADR 0057); own and carrier votes through the key with no popup, a low float asking for a key top-up, the wallet with a one-line reason otherwise (ADRs 0052, 0059); a "Top up key" button, the float pre-filled with 1 TRUST; publication v2; PR #21 findings 5 and 10. The picker is PR #33's (ADR 0034). Last, removing the wallet-model paths step 4 keeps, deprecated (ADR 0047) | `ui-reviewer` |
| 6 | Redeploy on 13579 with admins `0x0478…0F74` and `0x868f…Daf0`, predicate atoms, manifest | Blockscout verified and polled; `scripts/e2e-testnet.ts` passes against it. The enforcer is deployed ahead of steps 4-5: first `0x003f…34Af` (ADR 0035), then `0xEF4b…28C6` with the delegate link (ADR 0039), Blockscout verified, stress-tested with the ten test wallets (56/56) |

The base branch is `feat/delegation-account`, PR #27 rebased on `dev`; it replaces #27. Testnet
delegations signed against the current enforcer are signed again after step 6.
