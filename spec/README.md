# Specs

| Folder | What goes there |
|---|---|
| `brainstorm/` | ideas being explored, open points not settled |
| `plan/` | decided, ready to build, being built or done |
| `adr/` | one decision per file: context, decision, alternatives, consequences |

A brainstorm moves to `plan/` once its open points are settled. Done plans stay in `plan/`:
they explain why the code looks the way it does.

## Index

| Document | Status |
|---|---|
| [CONTEXT.md](CONTEXT.md) | glossary |
| [plan/quest-rework.md](plan/quest-rework.md) | done: BuildProof re-themed and re-branded as Quest |
| [plan/quest-ontology.md](plan/quest-ontology.md) | done: "best of" ontology, proposals, schedule, member split |
| [plan/quest-delegation.md](plan/quest-delegation.md) | plan, being built: delegated voting with ERC-7710 delegations (was `brainstorm/quest-delegation.md`, which ADRs 0001-0002 cite) |
| [quest-ontology.png](quest-ontology.png) | schema of the ontology and of delegation domains, used by the delegation plan |
| [adr/0001-delegations-spend-trust-with-a-cap-per-quest.md](adr/0001-delegations-spend-trust-with-a-cap-per-quest.md) | accepted, amended by 0003, 0004 and 0006 |
| [adr/0002-quest-dates-are-timestamp-atoms.md](adr/0002-quest-dates-are-timestamp-atoms.md) | accepted |
| [adr/0003-each-wallet-votes-through-its-own-voting-account.md](adr/0003-each-wallet-votes-through-its-own-voting-account.md) | superseded by 0019 |
| [adr/0004-delegation-domain-cap-once-per-quest-deposit-only.md](adr/0004-delegation-domain-cap-once-per-quest-deposit-only.md) | accepted |
| [adr/0005-quest-vote-enforcer.md](adr/0005-quest-vote-enforcer.md) | accepted |
| [adr/0006-a-delegate-votes-every-carried-voice-with-their-split.md](adr/0006-a-delegate-votes-every-carried-voice-with-their-split.md) | accepted, amended by 0019 |
| [adr/0007-results-are-snapshots-of-member-votes.md](adr/0007-results-are-snapshots-of-member-votes.md) | accepted |
| [adr/0008-quest-vote-enforcer-fixed-parameters.md](adr/0008-quest-vote-enforcer-fixed-parameters.md) | accepted |
| [adr/0009-timestamp-atoms-are-plain-text-an-exception-to-pinning.md](adr/0009-timestamp-atoms-are-plain-text-an-exception-to-pinning.md) | accepted |
| [adr/0010-quest-dates-start-and-end-in-utc.md](adr/0010-quest-dates-start-and-end-in-utc.md) | accepted |
| [adr/0011-the-scheduling-admin-stakes-the-minimum-and-redeems-the-old-schedule.md](adr/0011-the-scheduling-admin-stakes-the-minimum-and-redeems-the-old-schedule.md) | accepted |
| [adr/0012-the-app-reads-the-enforcer-from-a-per-chain-manifest.md](adr/0012-the-app-reads-the-enforcer-from-a-per-chain-manifest.md) | accepted |
| [adr/0013-quest-delegations-carry-the-enforcer-and-an-optional-expiry.md](adr/0013-quest-delegations-carry-the-enforcer-and-an-optional-expiry.md) | accepted, amended by 0019 |
| [adr/0014-how-the-app-plans-a-delegates-vote.md](adr/0014-how-the-app-plans-a-delegates-vote.md) | accepted, amended by 0019 |
| [adr/0015-the-wallet-revokes-its-voting-accounts-delegations-through-the-entrypoint.md](adr/0015-the-wallet-revokes-its-voting-accounts-delegations-through-the-entrypoint.md) | accepted |
| [adr/0016-a-signed-delegation-is-published-as-a-pinned-thing-and-verified-before-use.md](adr/0016-a-signed-delegation-is-published-as-a-pinned-thing-and-verified-before-use.md) | accepted |
| [adr/0017-no-deposit-on-the-side-opposite-an-owners-position.md](adr/0017-no-deposit-on-the-side-opposite-an-owners-position.md) | accepted, amended by 0019 |
| [adr/0018-delegation-defaults-after-the-liquidfeedback-review.md](adr/0018-delegation-defaults-after-the-liquidfeedback-review.md) | accepted |
| [adr/0019-the-voting-account-is-for-delegations-only.md](adr/0019-the-voting-account-is-for-delegations-only.md) | accepted |
