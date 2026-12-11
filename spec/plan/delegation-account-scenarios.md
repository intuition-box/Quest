# Delegation account: vote and chain scenarios

Status: decided (user, 2026-12-08), being built. The scenarios the fork suites run against the step 4
services, from the playground's story (`spec/brainstorm/playground/story.ts`: Max delegates to
Saulo, Saulo passes the voice to Zet, Zet votes, Saulo stops, Max revokes) and the edge cases
around it. Each scenario asserts an on-chain outcome (shares on the owner's wallet, the VA
balance, the enforcer's flag, the revert reason) and, where it applies, what the app's readers
report (`signalCast`, resolution attribution, `activeManager`).

The fork suites run on an anvil fork of 13579 with throwaway wallets. The core loop is replayed on
13579 on Jeremie's quests when a delegation window is open (user, 2026-12-08). The column 13579 records the live run of `apps/quest/scripts/scenarios-testnet.ts` (tx hashes and gas in `contracts/SECURITY_REVIEW.md`, "Scenarios on 13579").

## A. The loop

| # | Scenario | Expected | 13579 |
|---|---|---|---|
| A1 | The playground's story end to end: Max → Saulo → Zet, Zet votes, Saulo stops the relay, Zet's next vote fails, Saulo votes, Max revokes, Saulo's vote fails, Max votes his own | each vote lands on Max's wallet; refusals `CannotUseADisabledDelegation`; resolution credits Zet then Saulo; Max's own vote reads `own` | pass 2026-12-08 |
| A2 | The loop on a second quest after A1's revocation | nothing delegated passes; Max's own vote passes | pass 2026-12-08 |
| A3 | Max delegates again to Saulo after revoking (new salt) | the new delegation votes; the old hash stays refused | pass 2026-12-08 |

## B. Chain shapes

| # | Scenario | Expected | 13579 |
|---|---|---|---|
| B1 | Depth: Max → D1 → D2 → D3 → D4 → D5, D5 votes | lands on Max's wallet; gas recorded per depth; within the 500k + 1M per chain limit of the user operation (ADR 0046); depth 5 is the practical edge (1.07M call gas for one 6-link chain) | pass 2026-12-08 |
| B2 | Fan-out: Max delegates to Saulo, Ana and Bob; each votes the same quest | each delegation used once; caps independent; three positions on Max's wallet | pass 2026-12-08 |
| B3 | Fan-in: Saulo carries Max's, Ana's and Bob's voices and votes all of them with his own in one redemption | one transaction; each owner's wallet credited; Saulo's own vote reads `own` | pass 2026-12-08 |
| B4 | Two paths from one owner to one carrier: Max → Saulo and Max → Ana → Saulo | each delegation usable once per quest; the planner offers both | pass 2026-12-08 |
| B5 | Cycle: Max → Saulo → Max (the relay back to Max's DA) | redeemable, deposit on Max's wallet; `cycles.ts` flags it for the UI | pass 2026-12-08 |
| B6 | Same delegation on two quests | used once on each | pass 2026-12-08 (rerun after an RPC 429) |

## C. Rules of the enforcer

| # | Scenario | Expected | 13579 |
|---|---|---|---|
| C1 | The same delegation voted twice on one quest | second refused (use flag) | pass 2026-12-08 |
| C2 | Race: Saulo votes with Max's voice, then Zet votes through Saulo's relay on the same quest | Zet refused: the flag is shared from the first DA-signed link | pass 2026-12-08 |
| C3 | Cap: a vote above the cap, exactly at the cap, a relay with a lower cap | above refused, at passes, the relay's lower cap holds | pass 2026-12-08 |
| C4 | Domain: a quest-scoped delegation on another quest; a relay narrowed to one quest used elsewhere; a forged relay widening the domain | all refused (`OutOfDomain` or the enforcer's error) | pass 2026-12-08 |
| C5 | Window: delegated vote before start + 3 days, at the first and the last second, after end - 1 day; own vote outside the window | outside refused (`OutsideDelegationWindow`), boundaries as the contract defines; own vote passes | pass 2026-12-08 (before, inside, after); the exact-second boundaries cannot be hit live and are not proven on 13579 |
| C6 | Expiry: an expired delegation, a relay below an expired parent | refused (`TimestampEnforcer`) | pass 2026-12-08 |
| C7 | Budget: the VA holds less than the vote | refused; the own vote falls back to the wallet (`budget-low`) | pass 2026-12-08 |
| C8 | Counter stake: the delegate votes AGAINST where Max holds FOR; Max votes AGAINST where his delegate voted FOR for him | the planner skips the first; the own vote is blocked whole (ADR 0052) | pass 2026-12-08 |
| C9 | Deposit only: a chain whose execution withdraws or redeems | refused | pass 2026-12-08 |

## D. Revocations and keys

| # | Scenario | Expected | 13579 |
|---|---|---|---|
| D1 | The middle relay of B1 is revoked | below it refused, above it passes | pass 2026-12-08 |
| D2 | Max disables his manager link ("revoke everything") | every chain through it refused, Max's own vote by the DA refused, the wallet fallback still votes | pass 2026-12-08 |
| D3 | Saulo disables his manager link | every voice naming it stops: `DelegateLinkDisabled` (ADR 0039) | pass 2026-12-08 |
| D4 | Saulo not set up when Max delegates (delegate link zero); Saulo sets up later and votes | passes; the follow then re-signs with Saulo's link | pass 2026-12-08 |
| D5 | Lost key, a relay below a re-signed delegation | relay still votes (same hash, ADR 0054) | pass 2026-12-08 |
| D6 | Thief: a copied key signs Max → Pirate; Max recovers and ticks only Saulo | Pirate's delegation stays void; Saulo's re-signed passes (ADR 0057) | pass 2026-12-08; again with the tick list read by `listSignedByThroughManager` (R5, `contracts/SECURITY_REVIEW.md` "Remaining checks on 13579") |
| D7 | Taken over: the stolen key removes Max's wallet; Max disables the link and moves to DA v2; delegators follow | the thief votes nothing through the old link; delegations to Max follow to v2 and vote | pass 2026-12-08 |
| D8 | Two live manager links | `activeManager` ambiguous; setup blocked; the follow acts on nothing | pass 2026-12-08 |

## E. Forgeries and reading

| # | Scenario | Expected | 13579 |
|---|---|---|---|
| E1 | A relay signed by a key that is not a signer; a manager link whose delegator is not the VA; terms naming another wallet; non-canonical address words; `ANY_DELEGATE` | refused on chain or by `verifyManagerChain`, with the named fault | pass 2026-12-08 |
| E2 | The owner withdraws a position a delegate cast | passes from the wallet; the VA cannot withdraw | pass 2026-12-08 |
| E3 | Publication: a v1 payload, a delegate not a DA of `to`, a relay whose parent is not published, a re-signed delegation republished under the same hash | refused, refused, `parent-missing`, the valid row wins | pass 2026-12-08 |
| E4 | Attribution across DA versions, an unknown DA, an own vote and delegated votes in one transaction | delegate wallet, DA address, own kept out of delegated | pass 2026-12-08 |
