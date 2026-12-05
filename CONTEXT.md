# Intuition.box Quest

A weekly quest whose winners the Intuition.box members pick, on the Intuition graph. Members vote themselves or lend their vote to someone else.

## Language

### Quests

**Quest**:
A weekly assignment with a brief and a cash reward shared by three winners.
_Avoid_: challenge, hackathon, bounty

**Proposal**:
A quest on the Intuition.box Quest list that the verifier has not taken a position on yet.
_Avoid_: draft, candidate quest

**Active quest**:
A quest the verifier has taken a position on; from that moment its start and end dates are official and open and close its session.
_Avoid_: scheduled quest, live quest

**Verifier**:
An account funded by Intuition.box that takes positions on claims, on set triggers, to affirm "this is recognised by the Intuition.box Quest system".
_Avoid_: quest admin, sponsor, validator, oracle

**Session**:
The period between an active quest's start and end dates, during which voices on it count.
_Avoid_: voting window, round

**Entry**:
A deliverable submitted to a quest; voices on it count only once the verifier has taken a position on it.
_Avoid_: submission, project, best entry

### People

**Member**:
A person accepted into the intuition-box community on Atlas; members are the jury and all weigh the same.
_Avoid_: juror, judge, admin

**Participant**:
Anyone who votes by buying shares on entries, or submits, without being a member; their votes form the community signal.
_Avoid_: user, visitor, guest, voter

**Delegate**:
An account allowed, by a signed delegation, to cast someone else's voice.
_Avoid_: representative, proxy

**Fallback delegate**:
The one account a user must always have named, from their first login, to carry their voice on any quest where they do not vote themselves; it can be replaced, never removed.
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

**Deliberation**:
The step after a session closes, where members adjust their vote starting from the community signal and set the result.
_Avoid_: final vote, judging

**Community signal**:
The standings computed from every account's voice, members and participants alike.
_Avoid_: global vote, popular vote
