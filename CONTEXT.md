# Intuition.box Quest

A weekly quest whose winners the Intuition.box members pick, on the Intuition graph. Everyone votes; members' votes pick the winners. Anyone may vote themselves or lend their vote to someone else.

## Language

### Quests

**Quest**:
A weekly assignment with a brief and a cash reward shared by three winners.
_Avoid_: challenge, hackathon, bounty

**Proposal**:
A quest on the Intuition.box Quest list that no quest admin has scheduled yet.
_Avoid_: draft, candidate quest

**Scheduled quest**:
A quest a quest admin has given start and end dates, as triples, and in `QuestScope` by the on-chain admin; its dates open and close its session.
_Avoid_: active quest, live quest

**Quest admin**:
A wallet listed in `VITE_QUEST_ADMINS`: it schedules quests, sets rewards and approves members.
_Avoid_: verifier, owner, moderator

**Session**:
The period between a scheduled quest's start and end dates, during which voices on it count.
_Avoid_: round, phase

**Delegation window**:
The end of a session, from five days after its start to its end, when delegates may cast the voices they carry.
_Avoid_: phase 2, delegate phase

**Entry**:
A deliverable submitted to a quest with an `(entry, best of, quest)` claim; anyone may submit one.
_Avoid_: submission, project, best entry

### People

**Member**:
An account whose `(account, is member of, intuition.box)` claim a quest admin backs with a FOR stake; only members' voices pick the winners, and all weigh the same.
_Avoid_: juror, judge, admin

**Participant**:
Anyone who votes by buying shares on entries, or submits, without being a member; their votes form the community signal.
_Avoid_: user, visitor, guest, voter

**Delegate**:
An account allowed, by a signed delegation, to cast someone else's voice once per quest, by depositing only; the owner keeps the last word.
_Avoid_: representative, proxy

**Fallback delegate**:
The account a user may name, from their first login, to carry their voice on any quest where they do not vote themselves; members are suggested first.
_Avoid_: default delegate, backup voter

**Participation**:
How active an account has been, read from its positions on quest lists and entries; used to suggest fallback delegates.
_Avoid_: reputation, activity score, karma

### Voting

**Voice**:
One account's vote on one quest: everything it staked FOR and AGAINST that quest's entries, weighing 1 whatever the amounts.
_Avoid_: vote weight, ballot, points

**Voting account**:
The smart account the app creates for a wallet: the wallet owns it and funds it with the TRUST it will vote with, and it deposits in the wallet's name, so positions and identity stay on the wallet.
_Avoid_: smart wallet, vault, agent wallet, session account

**Community prediction**:
The standings computed from every account's voice when the delegation window opens, before delegates cast.
_Avoid_: bet, forecast, early vote

**Community signal**:
The standings computed from every account's voice, members and participants alike, at the end of the session.
_Avoid_: global vote, popular vote
