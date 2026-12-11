# Intuition.box Quest: glossary

A weekly quest whose winners the Intuition.box members pick, on the Intuition graph. Anyone
votes, and may lend their vote to someone else; members' votes pick the winners.

## Quests

**Quest**: a weekly assignment with a brief and a cash reward shared by three winners.
_Avoid_: challenge, hackathon, bounty.

**Proposal**: a quest on the Intuition.box Quest list that no admin has scheduled yet.
_Avoid_: draft, candidate quest.

**Scheduled quest**: a quest whose `starts_on` and `ends_on` timestamp atoms an admin holds
shares on; its dates open and close its session.
_Avoid_: active quest, live quest.

**Admin**: a wallet in `VITE_QUEST_ADMINS`, also listed in `QuestVoteEnforcer`; it schedules
quests, sets rewards and approves members.
_Avoid_: verifier, moderator.

**Session**: the period between a scheduled quest's start and end, during which votes on it
count.
_Avoid_: round, phase.

**Delegation window**: from a quest's start + 3 days to its end − 1 day, when delegates may vote.
_Avoid_: phase 2, delegate phase.

**Entry**: a deliverable submitted to a quest with an `(entry, best of, quest)` claim; anyone may
submit one.
_Avoid_: submission, project.

## People

**Member**: an account whose `(account, is member of, intuition.box)` claim an admin backs with a
FOR stake; only members' votes pick the winners, and all weigh the same.
_Avoid_: juror, judge.

**Participant**: anyone who votes or submits without being a member; their votes form the
community signal.
_Avoid_: user, visitor, guest.

**Delegate**: a wallet a delegation names; it deposits for the owner, once per quest, within the
delegation's domain and cap.
_Avoid_: representative, proxy.

**Fallback delegate**: a delegate named at onboarding for every quest; optional, members
suggested first.
_Avoid_: default delegate, backup voter.

**Participation**: how many quests an account has voted on; used to rank delegate suggestions
after members.
_Avoid_: reputation, activity score, karma.

## Voting

**Voice**: one wallet's vote on one quest, everything it staked FOR and AGAINST the quest's
entries, weighing 1 whatever the amounts.
_Avoid_: ballot, points, vote weight.

**Voting account**: the smart account a wallet owns and funds with the TRUST it budgets for its
delegates; it deposits in the wallet's name, so positions and identity stay on the wallet, and
cannot withdraw them. Owners vote directly from the wallet (ADR 0012).
_Avoid_: smart wallet, agent wallet, session account.

**Delegation account**: the multisig a wallet owns beside its voting account, which the wallet and
its browser keys sign for; it signs the wallet's delegations and relays, and casts its votes under
a link from the voting account (ADRs 0032, 0098). The framework's `DelegationManager` is another
contract.
_Avoid_: delegation manager, DM.

**Agent key**: the key of a member's own agent, held in the agent's wallet on the member's
computer. It is the only key that can use the member's ceilings (ADR 0102).
_Avoid_: agent wallet, bot.

**Agent delegation account**: the smart account a wallet owns alone, beside its voting account and its
delegation account, which stands between the wallet and its agent key: the wallet's ceilings name
it, and it gives the agent key its agent links (ADR 0101). 
_Avoid_: agent wallet, agent multisig.

**Agent signer**: the agent key once the member added it to the signers of their delegation
account (ADR 0105). It then signs delegations, relays and votes as a browser key does. It is not
a browser key and is not counted as one.

**Ceiling**: the most a member's agent could ever do for one kind of action, signed once by the
wallet in a terminal: a delegation from the wallet to its agent delegation account, usable by the agent key
only (ADR 0102).
_Avoid_: root delegation, max permission.

**Agent link**: the limits a member's agent works under now: a delegation from the agent delegation account
to the agent key, under a ceiling and never wider, signed by the wallet in the profile
(ADR 0102). The skill calls it the "working link".
_Avoid_: session, sub-delegation.

**Setup code**, **link code**: the two texts that go between a member's agent and their profile:
the setup code holds the signed ceilings, the link code the signed agent links. Neither holds a
key. The agent and the profile hand them over themselves (**hand-over**, ADR 0104); the member
pastes them only when that fails (ADR 0103).

**Hand-over**: how the codes travel without the member: the agent opens the profile with the
setup code in the address and a **return address** on the member's own computer, and the profile
sends the link code there once limits are signed (ADR 0104).

**Self-delegation**: retired by ADR 0012. It was the delegation from a voting account to its own
wallet through which the wallet voted (ADR 0003); owners now vote directly.

**Delegation**: a signed permission from a voting account to a delegate's wallet, with a domain,
a cap per quest and an optional expiry (ADR 0012).
_Avoid_: proxy, mandate.

**Quest publisher**: the app server's wallet that shares signed delegations and relays on the
graph, at its cost, and holds a position on each claim while it is live (ADR 0027).
_Avoid_: relayer (a different, later idea), attester (fine in prose).

**Browser key**: a P-256 key a browser keeps, registered as a signer of the wallet's delegation
account; it signs delegations and revocations with no wallet popup (ADRs 0028, 0032).
_Avoid_: session key, embedded wallet.

**Relay**: a delegation a delegate signs with its wallet to pass on a voice it carries.
_Avoid_: sub-delegation (fine in prose), redelegation.

**Domain**: what a delegation covers: the collection (every quest) or one quest.
_Avoid_: scope (fine in prose), topic.

**Community prediction**: the standings from every wallet's voice when delegations open.
_Avoid_: bet, forecast.

**Community signal**: the standings from every wallet's voice at the end of the session.
_Avoid_: popular vote.
