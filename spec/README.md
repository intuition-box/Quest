# Specs

| Folder | What goes there |
|---|---|
| `brainstorm/` | ideas being explored, open points not settled |
| `plan/` | decided, ready to build, being built or done |
| `adr/` | one decision per file: context, decision, alternatives, consequences |
| `research/` | background reading the decisions draw on; not a decision or a plan |

A brainstorm moves to `plan/` once its open points are settled. Done plans stay in `plan/`:
they explain why the code looks the way it does.

## Index

| Document | Status |
|---|---|
| [CONTEXT.md](CONTEXT.md) | glossary |
| [plan/quest-rework.md](plan/quest-rework.md) | done: BuildProof re-themed and re-branded as Quest |
| [plan/quest-ontology.md](plan/quest-ontology.md) | done: "best of" ontology, proposals, schedule, member split |
| [plan/quest-delegation.md](plan/quest-delegation.md) | plan, being built: delegated voting with ERC-7710 delegations (was `brainstorm/quest-delegation.md`, which ADRs 0001-0002 cite) |
| [plan/voting-account.md](plan/voting-account.md) | plan, built (step 5), testnet check pending: creating and funding the voting account |
| [plan/profile.md](plan/profile.md) | plan, built (step 5), testnet check pending: the profile page, voting account, delegations, voices carried and history |
| [plan/delegate-phase.md](plan/delegate-phase.md) | plan, built (step 5), testnet check pending: the delegate's vote in phase 2 |
| [brainstorm/onboarding.md](brainstorm/onboarding.md) | brainstorm: onboarding tutorial and phase indicator |
| [plan/resolution.md](plan/resolution.md) | plan, built (step 7): the resolution script, run on testnet quest 1 (provisional) |
| [plan/delegation-manager.md](plan/delegation-manager.md) | plan, decided (user, 2026-12-08), being built (steps 2-4 done, enforcer on 13579; step 4 carrier vote awaiting its 13579 run): a delegation manager per wallet driven by a browser key, popup-free delegation and own votes (ADRs 0032-0065) |
| [plan/delegation-manager-scenarios.md](plan/delegation-manager-scenarios.md) | plan, decided (user, 2026-12-08), being built: the vote and chain scenarios the fork suites run, from the playground's story and its edge cases |
| [brainstorm/auto-refill.md](brainstorm/auto-refill.md) | brainstorm, later: MetaMask auto-refill of the voting account |
| [brainstorm/popup-free-delegation.md](brainstorm/popup-free-delegation.md) | brainstorm: delegating, relaying and revoking without popups, the options and their costs at scale |
| [brainstorm/discord-notifications.md](brainstorm/discord-notifications.md) | brainstorm: a Discord bot tells owners when a delegate cast for them and when the last day opens |
| [brainstorm/delegate-picker-signals.md](brainstorm/delegate-picker-signals.md) | brainstorm: voices carried and Atlas attestations (trust, Governance), read from the graph, in the delegate picker |
| [research/liquid-democracy-state-2026.md](research/liquid-democracy-state-2026.md) | research, compiled 2026-06-27: the state of liquid democracy in 2025-2026, deployments, academic work, failures and trends |
| [quest-ontology.png](quest-ontology.png) | schema of the ontology and of delegation domains, used by the delegation plan |
| [adr/0001-delegations-spend-trust-with-a-cap-per-quest.md](adr/0001-delegations-spend-trust-with-a-cap-per-quest.md) | accepted, amended by 0003, 0004, 0006 and 0013 |
| [adr/0002-quest-dates-are-timestamp-atoms.md](adr/0002-quest-dates-are-timestamp-atoms.md) | accepted |
| [adr/0003-each-wallet-votes-through-its-own-voting-account.md](adr/0003-each-wallet-votes-through-its-own-voting-account.md) | superseded by 0012 |
| [adr/0004-delegation-domain-cap-once-per-quest-deposit-only.md](adr/0004-delegation-domain-cap-once-per-quest-deposit-only.md) | accepted, superseded in part by 0031 |
| [adr/0005-quest-vote-enforcer.md](adr/0005-quest-vote-enforcer.md) | accepted |
| [adr/0006-a-delegate-votes-every-carried-voice-with-their-split.md](adr/0006-a-delegate-votes-every-carried-voice-with-their-split.md) | superseded by 0013 |
| [adr/0007-results-are-snapshots-of-member-votes.md](adr/0007-results-are-snapshots-of-member-votes.md) | accepted |
| [adr/0008-quest-vote-enforcer-fixed-parameters.md](adr/0008-quest-vote-enforcer-fixed-parameters.md) | accepted |
| [adr/0009-timestamp-atoms-are-plain-text-an-exception-to-pinning.md](adr/0009-timestamp-atoms-are-plain-text-an-exception-to-pinning.md) | accepted |
| [adr/0010-quest-dates-start-and-end-in-utc.md](adr/0010-quest-dates-start-and-end-in-utc.md) | accepted |
| [adr/0011-the-scheduling-admin-stakes-the-minimum-and-redeems-the-old-schedule.md](adr/0011-the-scheduling-admin-stakes-the-minimum-and-redeems-the-old-schedule.md) | accepted |
| [adr/0012-the-voting-account-and-delegation-chains.md](adr/0012-the-voting-account-and-delegation-chains.md) | accepted |
| [adr/0013-planning-a-delegates-carried-vote.md](adr/0013-planning-a-delegates-carried-vote.md) | accepted |
| [adr/0014-distribution-and-discovery.md](adr/0014-distribution-and-discovery.md) | accepted |
| [adr/0015-the-delegation-ui-and-the-resolution-output.md](adr/0015-the-delegation-ui-and-the-resolution-output.md) | accepted |
| [adr/0016-delegation-ui-implementation-choices.md](adr/0016-delegation-ui-implementation-choices.md) | accepted: step 5's implementation choices |
| [adr/0017-passing-on-carried-voices.md](adr/0017-passing-on-carried-voices.md) | accepted: delegating passes on every carried voice at the same split |
| [adr/0018-passing-on-carried-voices-implementation-choices.md](adr/0018-passing-on-carried-voices-implementation-choices.md) | accepted: ADR 0017's implementation choices; a voice that would loop or has a zero cap is skipped, not refused |
| [adr/0019-delegation-reads-batched-and-scanned-from-the-deployment.md](adr/0019-delegation-reads-batched-and-scanned-from-the-deployment.md) | accepted: one batched client for delegation reads, log scans from the deployment block; supersedes in part 0016 |
| [adr/0020-delegated-votes-in-the-activity-feed.md](adr/0020-delegated-votes-in-the-activity-feed.md) | accepted: a delegated vote reads as the owner's, "cast by" the delegate, in the feed and the History; supersedes in part 0016, 0019 |
| [adr/0021-signal-on-a-delegate.md](adr/0021-signal-on-a-delegate.md) | accepted (user, 2026-12-06): the signal on a delegate: its whole FOR and AGAINST split on the last 5 ended quests, at each quest's snapshot block, top 3 marked |
| [adr/0022-resolution-script-snapshot-and-output.md](adr/0022-resolution-script-snapshot-and-output.md) | accepted (user, 2026-12-06): resolution script's snapshot block, members, delegated part and JSON output |
| [adr/0023-a-delegates-history-shows-the-votes-it-cast-for-others.md](adr/0023-a-delegates-history-shows-the-votes-it-cast-for-others.md) | accepted (user, 2026-12-06): a delegate's History also lists the votes it cast for others, found by its `RedeemedDelegation` logs; extends 0020 |
| [adr/0024-the-history-groups-a-cast-and-filters-by-role.md](adr/0024-the-history-groups-a-cast-and-filters-by-role.md) | accepted (user, 2026-12-06): the History shows a delegated cast as one expandable block and filters by role (All, My votes, Cast for others, Cast for me); extends 0020, 0023 |
| [adr/0025-the-activity-feeds-group-a-cast.md](adr/0025-the-activity-feeds-group-a-cast.md) | accepted (user, 2026-12-06): the global Activity and a quest's Activity also show a delegated cast as one expandable block, no chips; extends 0024 |
| [adr/0026-a-carried-line-under-the-minimum-deposit-skips-the-voice.md](adr/0026-a-carried-line-under-the-minimum-deposit-skips-the-voice.md) | accepted (user, 2026-12-06): a carried voice with a line under the vault's minimum deposit is skipped with its reason, the others cast; extends 0018, 0013 |
| [adr/0027-the-quest-publisher-shares-delegations.md](adr/0027-the-quest-publisher-shares-delegations.md) | accepted (user, 2026-12-06): the server's wallet (OWS) publishes signed delegations and holds a position on each claim, withdrawn on revocation; the owner only signs; amends 0014 |
| [adr/0028-the-browser-key-signs-for-the-voting-account.md](adr/0028-the-browser-key-signs-for-the-voting-account.md) | superseded by 0032; accepted (user, 2026-12-06): a non-extractable P-256 key the browser keeps, registered with `addKey`, signs delegations and the voting account's operations with no wallet popup; extends 0012, 0027 |
| [adr/0031-a-delegation-domain-is-the-collection-or-one-quest.md](adr/0031-a-delegation-domain-is-the-collection-or-one-quest.md) | accepted (user, 2026-12-08): a delegation's domain is the collection (depth 0) or one quest (depth 1), nothing deeper until attested; supersedes in part 0004 |
| [adr/0032-each-wallet-has-a-delegation-manager-driven-by-a-browser-key.md](adr/0032-each-wallet-has-a-delegation-manager-driven-by-a-browser-key.md) | accepted (user, 2026-12-08): a `MultiSigDeleGator` per wallet, address from the wallet, signed by the wallet and a secp256k1 browser key that pays its own gas; delegations name the delegate's delegation manager; supersedes 0028, amends 0012, 0027 |
| [adr/0033-the-manager-link-and-own-votes-through-the-delegation-manager.md](adr/0033-the-manager-link-and-own-votes-through-the-delegation-manager.md) | accepted (user, 2026-12-08): the voting account to delegation manager link, signed only by the voting account, sets no use flag; own votes go through it with no popup; supersedes in part 0012, amends 0004, 0005 |
| [adr/0034-onboarding-and-the-delegate-picker-with-the-delegation-manager.md](adr/0034-onboarding-and-the-delegate-picker-with-the-delegation-manager.md) | accepted (user, 2026-12-08): quest pages readable during onboarding, member search, Atlas attestations and membership link in the picker; amends 0021, 0015 |
| [adr/0035-the-manager-link-enforcer-is-deployed-on-13579-before-the-app-uses-it.md](adr/0035-the-manager-link-enforcer-is-deployed-on-13579-before-the-app-uses-it.md) | accepted (user, 2026-12-08): the manager-link enforcer is deployed on 13579 (`0x003f…34Af`) after its fork tests and stress-tested by script, before the services and UI; amends the delegation-manager plan's steps |
| [adr/0036-delegation-managers-are-versioned-and-the-live-manager-link-names-the-active-one.md](adr/0036-delegation-managers-are-versioned-and-the-live-manager-link-names-the-active-one.md) | accepted (user, 2026-12-08): the DM salt carries a version; the active DM is the one the wallet's live manager link names (v1 before onboarding); delegators are warned when a delegate moves; amends 0032 |
| [adr/0037-delegations-to-a-taken-over-delegation-manager-stay-live-until-revoked.md](adr/0037-delegations-to-a-taken-over-delegation-manager-stay-live-until-revoked.md) | accepted (user, 2026-12-08): corrects 0036, a delegator's voice to a taken-over DM stays usable until revoked; the warning prompts the revoke; automatic follow, notifications and an Intuition registry are later |
| [adr/0038-delegations-follow-their-delegate-to-its-new-delegation-manager.md](adr/0038-delegations-follow-their-delegate-to-its-new-delegation-manager.md) | accepted (user, 2026-12-08): on app open the delegator's browser key revokes a delegation to an old DM and signs it again to the delegate's active DM, no popup, can be turned off; supersedes in part 0037 |
| [adr/0039-a-delegation-names-its-delegates-manager-link-and-dies-with-it.md](adr/0039-a-delegation-names-its-delegates-manager-link-and-dies-with-it.md) | accepted (user, 2026-12-08): 160-byte terms name the delegate's manager link; once it is disabled every voice naming it stops at once; amends 0033, 0037, 0038 |
| [adr/0040-step-4-delivers-services-and-the-hooks-come-with-step-5.md](adr/0040-step-4-delivers-services-and-the-hooks-come-with-step-5.md) | accepted (user, 2026-12-08): step 4 delivers the services and the testnet check through them; the hooks switch with the screens in step 5 |
| [adr/0041-a-published-delegation-names-the-delegates-wallet.md](adr/0041-a-published-delegation-names-the-delegates-wallet.md) | accepted (user, 2026-12-08): the published triple names the delegate's wallet; readers check the delegate is one of its DMs; payload v2 |
| [adr/0042-the-setup-runs-in-one-sequence-at-the-first-action.md](adr/0042-the-setup-runs-in-one-sequence-at-the-first-action.md) | accepted (user, 2026-12-08): the whole setup runs in one guided sequence at the first action |
| [adr/0043-the-delegation-rules-file-follows-the-delegation-manager.md](adr/0043-the-delegation-rules-file-follows-the-delegation-manager.md) | accepted (user, 2026-12-08): the agents' delegation rules file is rewritten to ADRs 0032-0039 |
| [adr/0044-readers-recognise-delegation-manager-versions-1-to-5.md](adr/0044-readers-recognise-delegation-manager-versions-1-to-5.md) | accepted (Claude, 2026-12-08): readers derive DM versions 1 to 5; a cast by another DM keeps its address |
| [adr/0045-the-setup-saves-two-popups-when-the-fork-confirms-them.md](adr/0045-the-setup-saves-two-popups-when-the-fork-confirms-them.md) | accepted (user, 2026-12-08): float before addSigner, DM deployed by its first user operation, each kept once the fork confirms it |
| [adr/0046-a-vote-through-the-delegation-manager-is-simulated-from-it-first.md](adr/0046-a-vote-through-the-delegation-manager-is-simulated-from-it-first.md) | accepted (Claude, 2026-12-08): a DM vote is simulated by eth_call from the DM before signing; fixed call gas from the stress test |
| [adr/0047-the-app-reads-only-chains-through-the-delegation-manager.md](adr/0047-the-app-reads-only-chains-through-the-delegation-manager.md) | accepted (user, 2026-12-08): no legacy 96-byte path; the old format never reached production; amends 0041 on v1 payloads |
| [adr/0048-the-setup-stops-on-a-taken-over-or-ambiguous-manager.md](adr/0048-the-setup-stops-on-a-taken-over-or-ambiguous-manager.md) | accepted (Claude, 2026-12-08): setup stops on a taken-over DM or two live links; amounts done above zero; popup counts 8/7/6 |
| [adr/0049-a-follow-costs-one-revocation-and-runs-only-when-the-float-covers-all.md](adr/0049-a-follow-costs-one-revocation-and-runs-only-when-the-float-covers-all.md) | accepted (Claude, 2026-12-08): one user operation per follow, all or nothing on the float, cases not followed; corrects 0038 |
| [adr/0050-the-v2-publication-names-the-signing-and-the-named-wallet.md](adr/0050-the-v2-publication-names-the-signing-and-the-named-wallet.md) | accepted (Claude, 2026-12-08): v2 payload {chainId, kind, from, to, delegation}, checked against the DMs of both wallets; amends 0041 |
| [adr/0051-a-lost-browser-key-is-replaced-in-the-same-delegation-manager.md](adr/0051-a-lost-browser-key-is-replaced-in-the-same-delegation-manager.md) | accepted (user, 2026-12-08): replaceSigner in the same DM, same manager link; the new key re-signs what the old one signed; delegators do nothing |
| [adr/0052-an-own-vote-with-a-refused-line-is-blocked-whole.md](adr/0052-an-own-vote-with-a-refused-line-is-blocked-whole.md) | accepted (user, 2026-12-08): an own vote with a refused line (counter stake, below minimum) is not sent; the app names the line and asks to withdraw first |
| [adr/0053-the-manager-link-is-published-as-the-object-of-has-delegation-manager.md](adr/0053-the-manager-link-is-published-as-the-object-of-has-delegation-manager.md) | accepted (user, 2026-12-08), to confirm with Jérémy: (wallet, has delegation manager, atom of the signed manager link); amends 0050 |
| [adr/0054-a-re-signed-delegation-keeps-its-salt-and-hash.md](adr/0054-a-re-signed-delegation-keeps-its-salt-and-hash.md) | accepted (Claude, 2026-12-08): after a lost key the new key re-signs the same delegation, same salt and hash, so relays below stay valid; corrects 0051 |
| [adr/0055-the-user-picks-which-browser-keys-to-remove-on-recovery.md](adr/0055-the-user-picks-which-browser-keys-to-remove-on-recovery.md) | accepted (user, 2026-12-08): recovery lists the DM's keys, the user picks which to remove, in the same user operation that adds the new key; amends 0051 |
| [adr/0056-the-fork-confirms-both-setup-popup-savers.md](adr/0056-the-fork-confirms-both-setup-popup-savers.md) | accepted (Claude, 2026-12-08): both savers on by default, 6 popups for a fresh wallet instead of 8, confirmed on a 13579 fork |
| [adr/0057-the-user-picks-which-delegations-the-new-key-re-signs.md](adr/0057-the-user-picks-which-delegations-the-new-key-re-signs.md) | accepted (user, 2026-12-08): recovery lists the delegations to re-sign, the user ticks the ones it recognises, recent ones start unticked; amends 0051 |
| [adr/0058-step-4-is-proven-on-test-quests-and-replayed-on-jeremys-quests.md](adr/0058-step-4-is-proven-on-test-quests-and-replayed-on-jeremys-quests.md) | accepted (user, 2026-12-08): own votes on Jérémy's quest now, delegated votes on test quests before 12-10, replay on "Implement a feedback" from 12-12 |
| [adr/0059-a-carrier-votes-its-own-voice-and-the-voices-it-carries-in-one-action.md](adr/0059-a-carrier-votes-its-own-voice-and-the-voices-it-carries-in-one-action.md) | accepted (user, 2026-12-08): own vote and carried voices in one user operation, one button |
| [adr/0060-a-suspected-copied-key-is-handled-by-revoke-everything.md](adr/0060-a-suspected-copied-key-is-handled-by-revoke-everything.md) | accepted (user, 2026-12-08): no dedicated copied-key entry; the owner revokes everything and sets up again |
| [adr/0061-the-carrier-vote-repeats-the-carriers-split.md](adr/0061-the-carrier-vote-repeats-the-carriers-split.md) | accepted (Claude, 2026-12-08): carried voices repeat the carrier's split; a short own budget does not hold back the carried voices; a low float sends nothing |
| [adr/0062-pr-32-ui-is-ported-onto-the-manager-services.md](adr/0062-pr-32-ui-is-ported-onto-the-manager-services.md) | superseded by 0064: PR #35's contract and services stay; PR #32's UI and hooks are ported into step 5; #33 and #34 adapt to the v2 payload |
| [adr/0063-how-pr-32-to-34-are-reconciled-with-the-manager-model.md](adr/0063-how-pr-32-to-34-are-reconciled-with-the-manager-model.md) | accepted (user, 2026-12-08; proposed to Jérémy): we port #32's UI, the manager-link bound stays, secp256k1 key kept, first-vote setup if no extra popup, `has delegation manager`, #33/#34 adapted on their side, report then a #35 comment |
| [adr/0064-the-two-designs-are-shown-side-by-side-to-jeremy.md](adr/0064-the-two-designs-are-shown-side-by-side-to-jeremy.md) | accepted (user, 2026-12-08): no port or adaptation of #32-#34 now; the report shows Jérémy both designs side by side; supersedes 0062 and 0063 points 1 and 4 |
| [adr/0065-two-more-setup-savers-the-key-deploys-the-voting-account-one-transfer-funds-budget-and-float.md](adr/0065-two-more-setup-savers-the-key-deploys-the-voting-account-one-transfer-funds-budget-and-float.md) | accepted (user, 2026-12-08, to test on 13579): the key deploys the voting account and one transfer funds budget and float, 4 popups for a fresh wallet; off by default until a fresh wallet passes on 13579 |
| [adr/0066-pr-21-review-fixes-stack-on-pr-35.md](adr/0066-pr-21-review-fixes-stack-on-pr-35.md) | accepted (user, 2026-12-08): the fixes for findings 2-10 of the PR #21 review are made on `fix/pr21-review`, stacked on PR #35; its PR targets `dev` after #35 merges |
| [adr/0067-published-readers-page-through-every-row.md](adr/0067-published-readers-page-through-every-row.md) | accepted: the readers of published delegations, relays and manager links page through every row; the cycle graph loses its 1000-row bound (PR #21 review, finding 3) |
