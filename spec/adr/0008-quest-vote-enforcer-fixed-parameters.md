# 0008 — `QuestVoteEnforcer`: atom ids, args, timestamps, admins, offsets

**Status:** Accepted
**Date:** 2026-12-06
**Details:** `spec/plan/quest-delegation.md`, `contracts/SECURITY_REVIEW.md`

## Context

ADR 0005 defines the enforcer's checks but leaves open the values and encodings it needs:
which atom ids it pins, how the redeemer's args and the timestamp atoms are encoded, how the
admin list is kept, what cap the self-delegation signs, what the collection id is checked for,
and how tests reach the delegation window.

## Decision

**Testnet atom ids.** The app resolves terms by label at runtime (`consts/general.ts`:
`QUEST_COLLECTION`, `BEST_OF`, `META.startsOn`, `META.endsOn`) with `findCanonicalAtomByLabel`
(`lib/intuition/atoms.ts`): `GetAtomsByLabel` on `https://testnet.intuition.sh/v1/graphql`,
label equality, ordered by use as predicate then as object, first non-`TextObject`. Run with that
query on 2026-12-06 02:27 UTC, each label matched exactly one atom. Each id was checked on chain
13579, vault `0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91`, block 9,557,793:
`calculateAtomId(data)` returns it, `isTermCreated` and `isAtom` are true.

| Label | term_id | Atom data |
| --- | --- | --- |
| `Intuition.box Quest` | `0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659` | `ipfs://bafkreiatla64qyodt7o2ytaq6zmzq63nt7hs4kd5cenqsjzxdhvxqtzgqy` |
| `best of` | `0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313` | `ipfs://bafkreifwfwm2kt5x7ov5w7udfld2g43abxthpypjfwzhwweiuhnve6eqkm` |
| `starts_on` | `0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c` | `ipfs://bafkreigtwdjihhvhoebrtygizsm5exygk3uue74l5jrp6vponnvl54d36q` |
| `ends_on` | `0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6` | `ipfs://bafkreid6m2lliwie655g756ea67r4jmslg3wdjuvrwftvdwgjgb6y2yiny` |

Mainnet ids are read the same way before the mainnet deployment, in a new ADR.

**Args.** `args = abi.encode(Args)`, with
`Args { bytes32 questId; bytes32[] entryIds; ScheduleWitness startsOn; ScheduleWitness endsOn; }`
and `ScheduleWitness { bytes timestamp; address admin; }`. `entryIds[i]` is the entry behind the
execution's `i`-th term id. The owner's path ignores the witnesses. The enforcer recomputes every
term id from them; the args carry none. Terms are `abi.encode(address wallet, bytes32 domainId,
uint256 capPerQuest)`, 96 bytes.

**Timestamps.** A `starts_on` / `ends_on` object atom's data is the unix time in seconds as plain
decimal text, `"1765152000"`: 1 to 12 bytes, each `'0'`-`'9'`, anything else refused
(`InvalidTimestamp`). Leading zeros are accepted (the atom id is computed from the exact bytes).
This is a deliberate exception to the intuition skill's rule that atom data is a pinned IPFS URI,
for these two date atoms only: a contract cannot read IPFS (ADR 0002). Every other atom stays an
IPFS Thing.

**Admin list.** Kept by an `Ownable2Step` owner; `renounceOwnership` reverts. `setAdmin(address,
bool)`, owner only, emits `AdminSet`, and refuses the zero address and a no-op change. The
constructor takes the owner and up to 16 initial admins, listed through the same path.

**Self-delegation.** The voting account's self-delegation carries `QuestVoteEnforcer` with
`capPerQuest = type(uint256).max`. The owner's path never reads the cap; the value only matters if
the wallet relays its self-delegation, which the app never does.

**Collection membership.** Every execution, owner or delegated, requires
`(quest, best of, collection)` to exist, then applies the domain rule of ADR 0004.

**Offsets.** `DELEGATE_OPENS = 3 days` and `DELEGATE_CLOSES = 1 day` on both chains, as ADR 0005
states (user decision of 2026-12-06; the earlier idea of minutes on testnet is dropped). The
deploy script holds them as constants. Tests and testnet seeds exercise the window by
scheduling quests whose timestamp atoms lie in the past (start 3 days ago, end 2 days ahead);
forks may also use `vm.warp`.

**Rescheduling.** When a quest is rescheduled, the app (step 3) redeems the admin's shares from
the outdated schedule triples. The enforcer relies on this: it has no on-chain guard against two
admin-held `starts_on` (or `ends_on`) triples for one quest, and the redeemer may then witness
either one.

**Event consumers.** The resolution script (ADR 0007) keeps only `DelegationUsed` events whose
indexed `delegationManager` is the canonical DelegationManager
`0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3`, and pairs each with the `RedeemedDelegation` the
DelegationManager emitted in the same transaction. The reason: `beforeHook` is public, so anyone
can call it directly and emit `DelegationUsed` under their own address with values they chose.
That is harmless on chain, because the use flag is keyed by `msg.sender` and a direct caller
only writes its own namespace, which nothing reads; but an unfiltered event proves nothing
about a delegated vote.

## Alternatives considered

- **Resolve labels in the deploy script or hard-code ids in the contract**: a script cannot run
  the app's GraphQL resolution; hard-coded ids would need one contract per chain.
- **ISO dates or IPFS dates**: a contract cannot parse ISO dates cheaply nor read IPFS.
- **Packed args or schedule triple ids in the args**: hand-written decoding, and the ids would
  still have to be recomputed.
- **Only the domain check, no collection check**: a one-quest domain would not tie the quest to
  Intuition.box Quest.
- **Minutes on testnet**: dropped; one set of offsets means one behaviour to test.
- **An on-chain guard against duplicate schedules**: needs a registry or a search the contract
  cannot do.

## Consequences

- If the app's label resolution ever picks a different atom, the enforcer keeps the pinned one;
  the app should resolve these four ids from the deployment once step 3 writes timestamp atoms.
- A schedule triple created at the bare triple cost leaves the admin with no shares, so it does
  not count: scheduling must deposit FOR on each schedule triple.
- A testnet quest needs three days before delegates vote, unless it is scheduled in the past.
- Delisting an admin withdraws every schedule it holds from the next vote on.
