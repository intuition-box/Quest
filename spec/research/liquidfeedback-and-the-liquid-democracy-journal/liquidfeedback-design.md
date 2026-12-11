# Interaktive Demokratie e.V. and the Design of LiquidFeedback

Source notes. The primary sources are:
- (a) the LiquidFeedback core source, v4.2.2 (2021-02-05), read directly from the tarball. Most mechanics below come from `core.sql`, which documents itself through SQL `COMMENT ON` statements.
- (b) the book *The Principles of LiquidFeedback* (Behrens, Kistner, Nitsche, Swierczek; 1st ed., January 2014), read in full from the official free PDF.
- (c) the frontend v4.0.0 config (`config/example.lua`).
- (d) liquidfeedback.com, interaktive-demokratie.org and *The Liquid Democracy Journal*.

Source URLs:
- Core: https://www.public-software-group.org/liquid_feedback_core (tarball: http://www.public-software-group.org/pub/projects/liquid_feedback/backend/v4.2.2/liquid_feedback_core-v4.2.2.tar.gz)
- Book PDF: https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf
- Frontend: https://www.public-software-group.org/pub/projects/liquid_feedback/frontend/v4.0.0/liquid_feedback_frontend-v4.0.0.tar.gz

The book describes v3-era behaviour (2014). The core source is v4.2 (2020–2021). Where they differ, both are noted.

## Q1. Who is Interaktive Demokratie e.V.? (founders, purpose, history, deployments)

### Takeaway
Interaktive Demokratie e.V. is a Berlin non-profit research association, founded in June 2010. It was formed around the four creators of LiquidFeedback: Jan Behrens, Axel Kistner, Andreas Nitsche and Björn Swierczek. Development began in Sept 2009. The software is MIT-licensed and published by the Public Software Group e.V. Its first and most visible user was the German Pirate Party (2010 onward). Later users included Friesland county ("LiquidFriesland", 2012), corporations, NGOs and EU projects. A commercial arm, FlexiGuided GmbH, hosts installations.

### Cited Findings
- Sept 2009: Jan Behrens, Axel Kistner, Andreas Nitsche and Björn Swierczek begin developing LiquidFeedback. Oct 2009: the backend is released, and the frontend follows a month later, under the MIT/X11 license, by the Public Software Group. — [LiquidFeedback history](https://liquidfeedback.com/en/history.html)
- Jun 2010: "Interaktive Demokratie e.V." (Association for Interactive Democracy) is founded as an independent, non-partisan research institution. — [LiquidFeedback history](https://liquidfeedback.com/en/history.html)
- The book's imprint gives the full legal name "Interaktive Demokratie e. V. – Verein zur Förderung des Einsatzes elektronischer Medien für demokratische Prozesse" (association for promoting the use of electronic media for democratic processes), Johannisstraße 12, 10117 Berlin. Copyright 2014. — [Principles of LiquidFeedback PDF](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Current self-description: the association researches the opportunities and risks of technology for democracy, social cohesion, inclusion and conflict management, with a focus on deliberation, credible decision-making and democratic self-organization. Andreas Nitsche is named as a board member. Frequent collaborators include Michael Mäs, Ulrike Hahn and Davide Grossi. Since 2025 the association has taken part in the EU Horizon project PERYCLES ("Participatory Democracy that Scales"). — [interaktive-demokratie.org](https://interaktive-demokratie.org/)
- The software is published by the Public Software Group e.V. under the MIT/X11 license. The liquidfeedback.com site is © FlexiGuided GmbH. — [Open source page](https://liquidfeedback.com/en/open-source.html)
- The core is a PostgreSQL schema. Its delegation, feedback and voting logic is implemented in SQL views and PL/pgSQL. Core releases: 3.1.0 (2015-12-14), 3.2.0 (2016-04-24), 4.0.0 (2017-09-29, revised snapshot system), 4.1.0 (2018-11-18), 4.2.0 (2020-02-11), 4.2.1 (2020-12-05) and 4.2.2 (2021-02-05). — [Core page](https://www.public-software-group.org/liquid_feedback_core)

Deployment timeline:
- Jan 2010: the Berlin Pirate Party is the first user.
- Aug 2010: the national Pirate Party uses it to prepare motions for its November 2010 conference.
- 2014: Berlin gives its LiquidFeedback-based "Permanent General Assembly" organ status for binding resolutions.
- Sept 2011: SuMa Award.
- Jan 2012: Synaxon AG becomes the first corporate user.
- Mar 2012: Slow Food Germany uses it to draft bylaws.
- Jun 2012: v2.0.
- Aug 2012: US candidate Kurtis Hanna uses it.
- Sept 2012: Friesland county becomes the first citizen-participation deployment.
- Mar 2013: Harmonic Weighting and Proportional Runoff are added.
- Nov 2013: workshop in Yangon, Myanmar.
- Jan 2014: v3.0, plus the book launch in The Hague.
- Mar 2014: *Liquid Democracy Journal* launched.
- 2014: Islamabad (UNDP) and Tbilisi.
- Aug 2015: Bogotá ("Conectados por la Paz").
- Oct 2015: Swiss water-supply scenarios.
- Dec 2015: v3.1.
- 2016–2021: v4.0 developed under the EU projects WeGovNow and CO3 (Material Design UI, OAuth2, geospatial features, "blockchain-token voting"). Used in Athens, London, Paris, Turin and San Donà di Piave.
- Jul 2018: roadmap and prototype for a decentralized LiquidFeedback.
- May 2021: Spanish edition of the book.

Source for the timeline: [LiquidFeedback history](https://liquidfeedback.com/en/history.html)

Pirate Party detail. This comes from Swierczek, "5 years of Liquid Democracy in Germany", written 17 Aug 2011 and republished in *LDJ* Issue 1 on 20 Mar 2014:
- 25 Nov 2009: the Berlin board approves a test.
- 4 Jan 2010: Berlin's instance goes live (non-binding).
- 28 Feb 2010: Berlin's statutes add a "Liquid Democracy" section; results count as recommendations only.
- 16 May 2010: the federal conference (Bingen) decides to operate it as a non-binding opinion tool.
- June 2010: a real-names requirement is rejected; Berlin keeps pseudonyms.
- 13 Aug 2010: the federal instance goes live.
- 28 finished initiatives are adopted at the next assembly.
- The federal instance had more than 3,000 registered members.
- The federal board decided to delete voting data after four party conferences. A "Clearing House" was added for accreditation.

Source: [LDJ Issue 1](https://liquid-democracy-journal.org/issue/1/The_Liquid_Democracy_Journal-Issue001-02-Five_years_of_Liquid_Democracy_in_Germany.html)

LiquidFriesland. This comes from Jan Behrens, *LDJ* Issue 2, written 7 Jul 2014:
- Launched in Nov 2012 in Friesland county (about 100,000 inhabitants).
- Verified one-account-per-person.
- Not binding; results are input to the county council, which committed to put every successful initiative on its agenda.
- 458 people were active in at least one issue since startup, 183 in at least two, and 116 in at least three.
- The largest issue drew 104 participants. At most 37 ballots were cast in Q2 2014. About 0.1% of the population participated.
- Councillors chose not to participate. The county administration sometimes reported infeasibility too late.
- Raw ballot data was not public.

Source: [LDJ Issue 2](https://liquid-democracy-journal.org/issue/2/The_Liquid_Democracy_Journal-Issue002-07-LD_for_Civic_Participation_-_A_View_on_LiquidFriesland.html)

### Inferences
- The "association" and the "software team" are effectively the same four people. Publications by the association are therefore advocacy for the design as well as research about it. Read their claims about delegation (e.g. the "guru problem is unfounded") as the designers' position.
- In nearly every documented deployment, results were advisory/non-binding. Berlin's "Permanent General Assembly" (2014) is the notable exception.

### Gaps
- I did not find the association's founding statute or a full member/board list. The "about" URL I tried returned 404.
- I did not verify when the federal Pirate Party stopped using LiquidFeedback, nor details of its "Ständige Mitgliederversammlung" (SMV) debate.
- I found no source confirming whether or when LiquidFriesland ended. A Sept 2014 county evaluation reportedly counted about 550 registrations; this came from a search snippet only and is unverified.

## Q2. Issues and initiatives: creation, competing initiatives, phases, timings, quorums, supporters, suggestions

### Takeaway
An "issue" is an unnamed, numbered group of competing "initiatives". It is created together with its first initiative, whose initiator picks the subject area and the "policy". The policy fixes the timings, quorums and majority rules. Every issue passes through admission, discussion, verification and voting. Moving from admission to discussion requires one initiative to reach the "issue quorum" (supporters, potential supporters included). Moving to voting requires each initiative, separately, to reach the "initiative quorum" counting only *satisfied* supporters. Suggestions carry 4-level ratings that can make a supporter "potential" (conditional).

### Cited Findings

Issue structure
- Issues have no title or description. They are just "issue #1234", to avoid framing bias. They are shown in lists by the titles of their top 3 initiatives, sorted by Harmonic Weighting. — [Book §4.4](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Database triggers enforce that an issue must have at least one initiative and an initiative at least one draft. Removing the last initiative deletes the issue. — [core.sql v4.2.2](https://www.public-software-group.org/liquid_feedback_core)
- Any member with `initiative_right` in the unit may create an initiative. `voting_right` covers supporting initiatives, creating and rating suggestions, and voting. Per-member `weight` in the unit is an integer ≥ 0 and defaults to 1. `issue_privilege` can override these per issue. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- A `contingent` table rate-limits how many initiatives and text entries a member may create per time frame. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)

Choice of policy and area
- The first initiator chooses both the subject area and the policy. There is no moderator or "request commission". Rules of procedure outside the software must say which policies and areas may be used; resolutions made in the wrong area are void. — [Book §2.3, §4.7, §4.8](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- A policy contains:
  - `min_admission_time` and `max_admission_time`
  - `discussion_time`, `verification_time` and `voting_time`
  - `issue_quorum` (absolute) and `issue_quorum_num/den` (fraction)
  - `initiative_quorum` (absolute) and `initiative_quorum_num/den` (fraction)
  - Schulze `defeat_strength` and `tie_breaking`
  - direct/indirect majority settings (fraction, strict, positive, non_negative)
  - `no_reverse_beat_path` and `no_multistage_majority`
  - a `polling` flag

  Timings are copied into the issue when it is created. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- The book's example timings are admission 4 weeks, discussion 8 weeks, verification 4 weeks and voting 4 weeks. — [Book Fig. 4.4](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)

Phases. All initiatives of an issue share the same state.

1. **Admission.** Starts when the first initiative is created. It tests whether anyone cares.
   - At least one initiative must reach the issue quorum of supporters, potential supporters included.
   - If none does within `max_admission_time`, the issue is closed (`canceled_issue_not_accepted`). — [Book §4.6.1](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
   - v4 refinements in core.sql:
     - The issue must also have existed for at least `min_admission_time`.
     - The supporter count must be ≥ the absolute `policy.issue_quorum`, ≥ population × num/den, and ≥ a **dynamic area quorum**.
     - The dynamic area quorum (`area.quorum_standard`, `quorum_issues`, `quorum_time`, `quorum_exponent`, `quorum_factor`, `quorum_den`) rises as more accepted issues are open in that area.
     - The effective quorum is the maximum of these.
     - At most one issue per area is admitted per evaluation step; the one with the highest supporter count goes first. — [core.sql views `area_quorum`, `issue_quorum`, `issue_for_admission`](https://www.public-software-group.org/liquid_feedback_core)
   - The book (2014) says admission ends "instantaneously" when the quorum is reached. v4 adds the minimum time and one-at-a-time admission.
2. **Discussion.** Fixed duration (`discussion_time`).
   - Initiators may publish new drafts, and supporters are notified.
   - A supporter's support keeps counting even if they haven't acknowledged the new draft. The system displays who has seen the latest draft.
   - New alternative initiatives can be added.
   - Initiators may revoke their initiative. — [Book §4.6.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
3. **Verification.** Fixed duration.
   - Texts are frozen ("half_frozen": no new drafts, no revocation, no change of initiators).
   - New competing initiatives *can* still be added, e.g. to re-create one that was changed or revoked at the last minute.
   - Supporters can still add or withdraw support.
   - The rationale is anti-betrayal: initiators could otherwise change a draft drastically at the last minute.
   - At the end, each initiative must independently pass the second quorum, counting **satisfied supporters only**. Initiatives that pass are "admitted" to the vote. If none passes, the state becomes `canceled_no_initiative_admitted`. — [Book §4.6.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf); [core.sql](https://www.public-software-group.org/liquid_feedback_core)
4. **Voting.** Fixed duration.
   - "fully_frozen": no new initiatives, no interest changes, no support changes, no opinion changes.
   - Ballots cast are hidden until the voting phase ends, to reduce tactical voting. — [Book §4.6.4, §4.14](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)

Issue states (enum) — [core.sql](https://www.public-software-group.org/liquid_feedback_core):
- Active: `admission`, `discussion`, `verification`, `voting`
- Canceled: `canceled_by_admin`, `canceled_revoked_before_accepted`, `canceled_issue_not_accepted`, `canceled_after_revocation_during_discussion`, `canceled_after_revocation_during_verification`, `canceled_no_initiative_admitted`
- Finished: `finished_without_winner`, `finished_with_winner`

Revocation rule in v4:
- An issue is canceled for revocation only when *all* its initiatives are revoked.
- Outside admission, the cancellation also waits until no initiative has been revoked within the last `verification_time`. This leaves a grace window to re-create an alternative.
- Revocation is forbidden once the issue is half-frozen. — [core.sql `check_issue`](https://www.public-software-group.org/liquid_feedback_core)

Reference population for quorums
- The population counts:
  - members enlisted in the subject area,
  - plus members who declared interest in the issue (supporting directly creates interest automatically),
  - plus members who delegate into someone already counted.
- Example: population 500 and a 10% quorum means 50 supporters are needed. — [Book §4.9](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)

Supporters and suggestions
- Supporter counts are delegation-weighted. `supporter_count` and `satisfied_supporter_count` are sums of `weight` from the interest snapshot, which includes delegated weight. — [core.sql `finish_snapshot`](https://www.public-software-group.org/liquid_feedback_core)
- Only supporters (including potential ones) may write or rate suggestions. Rating a suggestion automatically makes you a supporter.
- Ratings are on 4 levels:

  | Degree | Meaning |
  |---|---|
  | +2 | must be implemented (fulfilment required for support) |
  | +1 | should be implemented |
  | −1 | should not be implemented |
  | −2 | must not be implemented (fulfilment cancels support) |

  Each rating also carries "implemented / not implemented" in the rater's own judgment.
- You become a **potential supporter** if you mark a suggestion "must" + "not implemented", or "must not" + "implemented". Otherwise you are a **satisfied supporter**.
- All ratings are visible to all participants.
- Initiators are never forced to adopt suggestions. — [Book §4.1.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf); [core.sql `opinion.degree`](https://www.public-software-group.org/liquid_feedback_core)
- Initiatives are sorted by "Harmonic Weighting", which limits how much clone initiatives can affect others' positions. Suggestions are sorted by a "Proportional Runoff" algorithm (`proportional_order`). Both were added in Mar 2013 to protect minorities. — [core.sql](https://www.public-software-group.org/liquid_feedback_core); [history](https://liquidfeedback.com/en/history.html)
- A "polling" policy option creates issues without an issue quorum, for administration-created polls; their "polling" initiatives skip the initiative quorum. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)

### Inferences
- The two-quorum design separates two questions. The first quorum (supporters or potential supporters, any single initiative) asks "should we discuss this at all?" The second (satisfied supporters, per initiative) asks "is this specific text worth everyone's vote?"
- Delegated weight counts toward both quorums. A delegate's support of an initiative therefore carries their trusters' weight in admission, not only in the final vote.
- The design deliberately replaces moderators with timing rules plus quorums plus sorting algorithms ("collective moderation").

### Gaps
- The frontend's handling of "interest" and area membership in v4 may differ from the book. I did not check frontend code for this.
- I did not extract the exact Harmonic Weighting or Proportional Runoff formulas. They are in book §4.10.1–4.10.2 and core.sql if needed.

## Q3. Voting: Schulze, preferential ballots, status quo, ties, majority requirements

### Takeaway
The final vote uses a preferential ballot: approve, abstain or disapprove each admitted initiative, with rankings allowed inside the approval and disapproval sections. Ballots are counted with the Schulze method, with the status quo as an implicit extra candidate. A winner must beat the status quo and meet the policy's direct and indirect majority thresholds; otherwise the issue finishes without a winner. Ties go to the earlier-created initiative, and to the status quo if an initiative ties with it. There is no randomness, so results are verifiable.

### Cited Findings
- Ballot: each voter can approve or disapprove each admitted initiative, rank preferences within approvals and within disapprovals, or abstain. In the database, `vote.grade` > 0 means accept, < 0 means reject, and 0 or no row means abstention. Different positive or negative numbers express preferences. — [Book §4.12 Fig 4.10](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf); [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- Why Schulze: it satisfies Independence of Clones, which matters because there is no committee to merge near-duplicate proposals. It also satisfies ISDA (independence of Smith-dominated alternatives) and has been used in practice. — [Book §4.11–4.12](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Defeat strength options: `simple` (winning votes only) or `tuple` (winning votes first, then losing votes; recommended). Tie-breaking options: `simple` (initiative ids) or `variant1`/`variant2` (TBRL with sequentially forbidden shared links; recommended). — [core.sql types](https://www.public-software-group.org/liquid_feedback_core)
- Tie rule:
  - Second ballots are rejected because they cause delay and implicitly favour the status quo.
  - Lotteries are rejected because they are not verifiable.
  - So the earliest-created initiative wins, measured by its first draft so that updating a draft is not penalized.
  - If an initiative ties with the status quo, the status quo wins. — [Book §4.12.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Eligibility. An initiative is eligible if:
  - it has a `direct_majority`, meaning positive/(positive+negative) ≥ (or >, if strict) num/den, plus the absolute `direct_majority_positive` and `direct_majority_non_negative` thresholds;
  - it has an `indirect_majority` (the same test along beat paths to the status quo);
  - it is `better_than_status_quo` in the Schulze ranking;
  - and, if the policy enables them, it has no `reverse_beat_path` and no `multistage_majority`.

  The winner is the eligible initiative with the best Schulze rank. If none is eligible, the state is `finished_without_winner`. — [core.sql initiative columns](https://www.public-software-group.org/liquid_feedback_core)
- The book's status-quo options:
  1. direct supermajority
  2. beat-path supermajority
  3. prohibit reverse beat paths
  4. detect multistage majorities (unstable results)

  The authors recommend options 2 + 3 over direct supermajorities, which can produce paradoxes. Example: B beats everything 90/10 yet cannot win under a 2/3 direct rule. — [Book §4.12.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Position on supermajorities: a 2/3 supermajority gives status-quo supporters twice the weight of other voters. Supermajorities "break the principles of democracy" and should be exceptional (e.g. statutes). They must never be mistaken for minority protection. — [Book §4.13](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- The issue's `voter_count` is the sum of direct voters' weights, delegations included. `positive_votes`, `negative_votes` and `first_preference_votes` are also delegation-weighted. — [core.sql `close_voting`](https://www.public-software-group.org/liquid_feedback_core)

### Inferences
- There is no turnout quorum for the final vote in core v4. Quorums act only at admission and verification, as supporter quorums. Absolute floors can be imposed via `direct_majority_positive` and `direct_majority_non_negative`.
- "Auto-reject" in the sense of the brief corresponds to "status quo wins": no initiative is eligible, or the issue is canceled. I found no separate auto-reject mechanism.

### Gaps
- I did not reproduce the full multistage-majority definition. It is in the core.sql comment on `policy.no_multistage_majority` and in book §4.12.3.

## Q4. Delegation: scopes, precedence, transitivity, active/inactive, override, revocation, freezing, cycles, weight limits, visibility

### Takeaway
Delegations are transitive, unrestricted, unattenuated and revocable at any time. They can be set at three scopes: **unit** (all areas in an organizational unit), **area** (subject area) and **issue**. The most specific scope wins. An area- or issue-level delegation with an empty trustee explicitly blocks a broader delegation.

Any direct participation *suspends* a member's outgoing delegation for that issue without deleting it. Participation means interest or support during the discussion phases, and casting a ballot during voting. Delegated weight is computed *backwards from actual direct voters*: weight reaches only members who acted. A chain that ends in a non-voter contributes nothing.

Vote weights are resolved at the moment voting closes, using delegations current at that time. Support and quorum weights are captured in snapshots at the end of admission, discussion and verification.

Inactive members are dropped from delegation resolution. Optional delegation-confirmation prompts address "forgotten" delegations. There is no cap on accumulated weight, and all delegations used are published.

### Cited Findings

Data model
- Table `delegation(truster_id, trustee_id, scope, unit_id | area_id | issue_id)`. Constraints:
  - `cant_delegate_to_yourself`
  - exactly one of unit/area/issue set according to scope
  - unique per (scope object, truster): one outgoing delegation per member per unit, per area and per issue
  - `trustee_id` may be NULL except at unit scope (`no_unit_delegation_to_null`)

  — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- A NULL trustee means "outgoing delegation is explicitly disabled by a delegation with trustee_id set to NULL". This is how a member opts out of a broader default for one area or issue. — [core.sql `delegation_chain_row.disabled_out`](https://www.public-software-group.org/liquid_feedback_core)
- Units form trees, but "Delegations are not inherited through these trees". A delegation in a parent unit does not apply in a sub-unit. — [core.sql `unit` comment](https://www.public-software-group.org/liquid_feedback_core)

Precedence
- The enum `delegation_scope` is ('unit','area','issue'), and "order is relevant". The views `area_delegation` and `issue_delegation` choose, per truster, the matching delegation with `ORDER BY scope DESC`, so issue beats area beats unit. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- Book: "Whenever a more fine-graded delegation exists (e.g. a delegation for a particular issue), a more general delegation (e.g. a delegation for the respective organizational unit) is overruled for the affected subject area or issues." — [Book §2.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Worked example (book Fig. 2.4/2.5): Alice delegates finances to Bob; Bob delegates finances to Chris and everything else to Fran; Daisy and Gerry delegate traffic to Ernie, who delegates everything to Fran. Potential weight on finance issues: Chris has 3. On traffic issues: Fran has 5. — [Book §2.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)

Transitivity and no restrictions
- Delegations are transitive "without restrictions". There is no maximum chain length, no non-transferable delegations and no attenuation/decay factor.
- The authors' reasons:
  - Restrictions would make Alice lose the restricted votes if she delegates onward. She would then be pushed to vote herself, share her password, or copy Bob's ballot manually, which creates invisible off-system delegations.
  - Technically skilled users could automate such ballot-copying, which discriminates against less skilled users.
  - "The same holds, when attempting to 'attenuate' delegated voting weight." — [Book §2.2.3, §2.4.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Accountability argument: with transitive chains, every intermediate proxy is a point of intervention. In the book's Fig. 2.10, two intermediaries revoking can cut a popular delegate's weight from 9 to 4. Directly collected delegations would need five individual revocations. — [Book §2.4.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- A delegation is framed as "automated copying of the ballot of a trustee". On that reading, every voter still has exactly one vote ("one man – one vote"). — [Book §2.2.1, §2.4.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)

Override and suspension
- "If you enter a discussion by supporting or opposing proposals or make your own proposals, then you can't delegate your vote during discussion. If you participate in a final voting, you can't delegate in that final voting. Any form of direct participation will suspend existing delegations. (A proxy can not vote in the presence of the principal.)" — [Book §2.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- In code, `delegation_chain` defines "participation" as:
  - before full freeze: having an `interest` row in the issue (created automatically on support);
  - during or after voting: being a `direct_voter`.

  A participating member's outgoing delegation is "overridden" for that issue. — [core.sql `delegation_chain`](https://www.public-software-group.org/liquid_feedback_core)
- Suspension is not revocation: the delegation stays stored and applies again to later issues. — [Nitsche & Grossi 2025 summary](https://interaktive-demokratie.org/news/2025/20250612-Delegations-as-Adaptive-Representation-Patterns--Rethinking-Influence-in-Liquid-Democracy.en.html); [Nitsche 2026 preprint summary](https://interaktive-demokratie.org/news/2026/20260914-Process-Embedded-Liquid-Democracy-and-Adaptive-Representation.en.html)

How weight is computed (exact algorithm, `close_voting` → `add_vote_delegations` → `weight_of_added_vote_delegations`)
1. At close, direct voters are deleted if they are inactive or lack voting right. Each remaining direct voter gets `ownweight` = privilege weight (default 1, overridable per issue).
2. For each direct voter D, the algorithm recursively walks *incoming* delegations from the `issue_delegation` view. That view applies the precedence rule and includes only trusters who are `active` and have voting right.
3. A truster T is added as a `delegating_voter` only if T is not itself a direct voter and not already counted. T's weight = T's ownweight + the weight of T's own incoming trusters, recursively.
4. The full chain is stored in `delegate_member_ids`. D's weight = ownweight + the sum of the added delegating weights. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)

Consequences of this algorithm:
- A non-voting intermediary passes weight through. If A→B→C and only C votes, C gets A and B.
- A chain that ends at someone who doesn't vote yields nothing. That weight simply isn't counted; there is no fallback to another delegate.
- Each truster is counted once, so cycles cannot inflate weight. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)

The same recursive procedure (`weight_of_added_delegations_for_snapshot`) runs on interest and support snapshots. It weights supporter counts and the reference population during admission, discussion and verification. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)

When delegations are "frozen"
- Snapshots record the population, supporters and the delegations used. They are taken regularly (lf_update runs about every 5 minutes) and pinned at phase boundaries: `admission_snapshot_id` (accepted or canceled), `half_freeze_snapshot_id` (end of discussion) and `full_freeze_snapshot_id` (end of verification). Quorum decisions use these snapshots. — [core.sql](https://www.public-software-group.org/liquid_feedback_core); [README](https://www.public-software-group.org/liquid_feedback_core)
- The book: snapshots record who was counted in the population and who supported what, as potential or satisfied supporters and with the draft version seen, "at the end of the admission, discussion and verification phases". They also record every voter's ballot at the end of voting and "all used delegations for these processes (i.e. who delegated to whom)". — [Book §5.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- For the final vote, delegations are **not** frozen at the start of voting. `close_voting` resolves weights from the live `delegation` table when the voting phase ends. Once the issue is closed, `forbid_changes_on_closed_issue` triggers prevent changes to `direct_voter`, `delegating_voter` and `vote`. The frontend's delegation update action (v4.0.0) has no check on issue state. A member can therefore change or revoke a delegation during voting, and it takes effect at close. — [core.sql](https://www.public-software-group.org/liquid_feedback_core); [frontend v4.0.0 `app/main/delegation/_action/update.lua`](https://www.public-software-group.org/pub/projects/liquid_feedback/frontend/v4.0.0/liquid_feedback_frontend-v4.0.0.tar.gz)

Cycles
- The authors call the cycle problem a "myth". A cycle only exists while no one in it is active, and then it has no effect. When anyone in the cycle votes, their outgoing link is suspended and the cycle opens. Example: in A→B→C→A, if only Alice votes she carries weight 3. — [Book §2.4.1](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- `delegation_chain` detects loops and tags rows `first`, `intermediate`, `last` or `repetition` for display. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- The association later argued that deliberate cycles are a feature, a "compound endpoint" or fallback against forgotten votes. It opposes algorithmic fixes that reassign unused votes. — [Behrens/Kistner/Nitsche/Swierczek 2021](https://interaktive-demokratie.org/news/2021/20210328-The-Temporal-Dimension-in-the-Analysis-of-Liquid-Democracy-Delegation-Graphs.en.html); [Nitsche & Grossi 2025](https://interaktive-demokratie.org/news/2025/20250612-Delegations-as-Adaptive-Representation-Patterns--Rethinking-Influence-in-Liquid-Democracy.en.html)

Inactive members and confirmation
- `member.active` is set to FALSE automatically when `last_activity` is older than `system_setting.member_ttl` (function `check_activity`). "Memberships, support and votes are taken into account when corresponding members are marked as active." Inactive trusters are excluded from the delegation views, and inactive direct voters are removed at close. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- Book: LiquidFeedback can require delegations to be confirmed regularly, "to protect people from 'forgetting' their outgoing delegations and to avoid empowering people with a greater voting weight than actually intended. The voting weight of people who don't use the system for a given period of time will automatically be suspended until those people return and acknowledge their own outgoing delegations." — [Book §2.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Frontend config, all off by default:
  - `check_delegations_interval_soft` (example "3 months") advises users to re-check their unit and area delegations.
  - `check_delegations_interval_hard` (example "6 months") forces the check at login.
  - `check_delegations_default` is "confirm", "revoke" or "none".
  - `delegation_warning_time` (example "6 months") warns a truster when their trustee has been inactive that long.

  The core stores `member.last_delegation_check` and `session.needs_delegation_check`. — [frontend v4.0.0 config/example.lua](https://www.public-software-group.org/pub/projects/liquid_feedback/frontend/v4.0.0/liquid_feedback_frontend-v4.0.0.tar.gz); [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- The frontend refuses a delegation to a trustee who has neither voting nor initiative right in the unit. A global `config.disable_delegations` switch exists. — [frontend update.lua](https://www.public-software-group.org/pub/projects/liquid_feedback/frontend/v4.0.0/liquid_feedback_frontend-v4.0.0.tar.gz)

Weight limits
- The code has no cap on accumulated delegated weight. Weights are summed as INT4. The only per-member weighting is `privilege.weight` (default 1, ≥ 0), which is set administratively. — [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- The book argues explicitly against caps, chain-length limits and attenuation (see Transitivity above). — [Book §2.4.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)

Delegation scope beyond voting
- Delegations apply to support, the quorum population and suggestion rating, not only to the final vote. "Delegation can cover any quantifiable activity." — [Book §2.3, §4.2](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf); [Nitsche & Grossi 2025](https://interaktive-demokratie.org/news/2025/20250612-Delegations-as-Adaptive-Representation-Patterns--Rethinking-Influence-in-Liquid-Democracy.en.html)

Visibility
- "All used delegations for these processes (i.e. who delegated to whom)" are published as voting-relevant data. See Q5.

### Inferences
- Design pattern: default delegations (unit) are overlaid by area and then issue delegations. Explicit "no delegation" works as a mask at area or issue level. The member's own action suspends delegation per issue. Weight is computed by recursion from actual voters at close. This is simple, cycle-safe and needs no graph-wide solver.
- Because vote weights are resolved at close, a truster who disagrees with how their delegate voted can override by voting themselves or by re-delegating until the deadline. Ballots are hidden during voting, though, so the truster only sees the delegate's vote afterwards. Whether the frontend shows a delegate's ballot to trusters before close was not verified.
- A non-voting final delegate makes weight disappear rather than fall back to someone else. The authors defend this as informative: the network "learns" from delegates' behaviour.

### Gaps
- I did not verify whether the v4 frontend lets trusters see their trustee's ballot during voting. The book says ballots are hidden until voting ends.
- I did not verify typical production values of `member_ttl` (e.g. in Pirate Party instances).
- I did not separately trace in code exactly how "interest" without support affects suspension during admission and discussion. Per `delegation_chain`, any `interest` row counts as participation before full freeze.

## Q5. Accountability and transparency: are votes and delegations public, and why?

### Takeaway
LiquidFeedback deliberately has **no secret ballot**. It is a "recorded vote" (roll-call) system: all ballots, supports, suggestion ratings and delegations are attributable and published. The authors argue that secret electronic voting cannot be verified by voters (the "Wahlcomputerproblem"). Verifiability therefore requires open ballots plus one verified account per real person. They advise using paper ballot boxes whenever secrecy is needed. Ballots are hidden only *during* the voting phase, to reduce tactical voting.

### Cited Findings
- "LiquidFeedback is not implementing secret voting but only aims for those use cases where a recorded vote is intended… solely relies on the 'open electronic ballot'." Pseudonymous operation turns it into an unverifiable "voting computer type II" and is "strongly discouraged" for democratic purposes. "Whenever a secret ballot is desired, we strongly urge to refrain from using any electronic voting solution (including LiquidFeedback) and recommend to use real ballot boxes." — [Book §3.6](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- "LiquidFeedback publishes all voting-relevant data in both human readable and machine readable form": the final ballots, who supported which initiative (potential or satisfied, and which draft they had seen) and all delegations used. The data must be spreadable across channels so voters cannot be shown different data. — [Book §5.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- "LiquidFeedback was designed for voting by roll call ('recorded vote') only… not intended for anonymous use… [nor] pseudonymous use." Accreditation must guarantee one account per entitled person, with regular reconciliation against the member database. Some parties also require periodic public introduction of users at local assemblies to prevent sock puppets and identity theft. — [Book §6.1.1, §6.3.1](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- Ballots are temporarily hidden during the voting phase as one of three anti-tactical-voting measures. — [Book §4.6.4, §4.14](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- "The best weapon of a dictatorship is secrecy, but the best weapon of a democracy should be the weapon of openness" (Niels Bohr epigraph). Transparency is defined as "traceability to ensure integrity". — [Book front matter, §1.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf)
- The verification *phase* is unrelated to vote verifiability. It is an anti-bait-and-switch freeze period (see Q2). Separately, core v4 has a `verification` *table*, which holds identity-verification requests for participants. — [Book §4.6.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf); [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- `lf_export` produces a public export "containing all but private data". — [core README](https://www.public-software-group.org/liquid_feedback_core)
- In practice the Pirate Party diverged:
  - Berlin allowed pseudonyms (June 2010 vote against real names), which the authors say made voting unverifiable.
  - Invite codes in the member database allowed de-pseudonymization.
  - A data-protection faction (e.g. Frank Rieger of the CCC) pushed for "digital forgetting", and the federal board decided to delete voting data after four party conferences.
  - As of Aug 2011 the membership check had never been run. — [LDJ Issue 1 (Swierczek, 2011/2014)](https://liquid-democracy-journal.org/issue/1/The_Liquid_Democracy_Journal-Issue001-02-Five_years_of_Liquid_Democracy_in_Germany.html)

### Inferences
- In the designers' model, public delegations and public ballots are the accountability mechanism for delegates: trusters can see how their delegate voted and revoke. Hiding ballots only until close balances this against tactical voting.

### Gaps
- I did not verify which deployments, such as LiquidFriesland or corporate ones, actually published raw ballots. Behrens notes that raw LiquidFriesland ballot data was not public.

## Q6. Known problems and redesigns over time

### Takeaway
The problems on record are: pseudonymity versus verifiability, and data deletion, in the Pirate Party; "forgotten" delegations and inactive accounts, addressed by `member_ttl` deactivation, delegation-confirmation prompts and inactive-trustee warnings; "super-voters" with large delegated weight, documented empirically in the Pirate Party; and low or declining participation in civic use. Redesigns include:
- quorum and sorting algorithms against clone and noisy-minority effects (2013)
- dynamic area-based issue quorums and minimum admission time (v4)
- a revised snapshot system (v4.0)

The association does not respond to power concentration with caps. Its answer is suspension, revocability, transitivity as checkpoints, and a temporal and process view of delegation.

### Cited Findings
- Super-voters: an ICWSM 2015 study of the Pirate Party's LiquidFeedback (Kling, Kunegis, Hartmann, Strohmaier, Staab) confirms that "super-voters" with many delegations emerge. They do not consistently use their power to change outcomes and tend to vote with the majority, which the authors read as a stabilizing effect. — [arXiv 1503.07723](https://arxiv.org/abs/1503.07723v1)
- The association's 2021 response:
  - Single-decision static delegation-graph analyses overestimate delegation endpoints.
  - Activity breaks chains, giving shorter effective chains in important decisions.
  - Members can set unit defaults, override them per area or issue, or opt out.
  - It opposes automatic reassignment of unused votes. — [Interaktive Demokratie 2021](https://interaktive-demokratie.org/news/2021/20210328-The-Temporal-Dimension-in-the-Analysis-of-Liquid-Democracy-Delegation-Graphs.en.html)
- 2025 (Grossi & Nitsche, PERYCLES; arXiv 2506.09789):
  - The "guru problem" is "largely unfounded" because transitive influence decays quickly. Expected influence through transitive delegation decays exponentially.
  - Repeated engagement in a domain builds potential influence ("epistemic specialization").
  - Many proposed "fixes" are counterproductive. — [Interaktive Demokratie 2025](https://interaktive-demokratie.org/news/2025/20250612-Delegations-as-Adaptive-Representation-Patterns--Rethinking-Influence-in-Liquid-Democracy.en.html)
- 2026 (Nitsche, "Process-Embedded Liquid Democracy: Complementary Delegation and Adaptive Representation", Zenodo doi:10.5281/zenodo.22746745):
  - Effects of delegation depend on how it is embedded in the process.
  - Key properties are complementary delegation, automatic suspension, transitivity, persistent and layered delegation, and activity.
  - "Adaptive representation" means effective representation varies by issue and stage depending on where people intervene directly. — [Interaktive Demokratie 2026](https://interaktive-demokratie.org/news/2026/20260914-Process-Embedded-Liquid-Democracy-and-Adaptive-Representation.en.html)
- Further association outputs on this theme:
  - "Power in Liquid Democracy: A Network Centrality Approach" (13 Aug 2026)
  - an IJCAI-ECAI 2026 survey of computational social-choice models of liquid democracy (19 Aug 2026)
  - a Digital Democracy Podcast episode on recall and suspension in LiquidFeedback (1 Sep 2025)

  I saw titles only. — [interaktive-demokratie.org](https://interaktive-demokratie.org/)
- Forgotten delegations and inactivity: periodic delegation confirmation and suspension of inactive users' weight (book). Implemented as `member_ttl` / `check_activity`, `check_delegations_interval_soft/hard` and `delegation_warning_time`. — [Book §2.3](https://liquidfeedback.com/pub/The_Principles_of_LiquidFeedback_1st_edition_online_version.pdf); [frontend config](https://www.public-software-group.org/pub/projects/liquid_feedback/frontend/v4.0.0/liquid_feedback_frontend-v4.0.0.tar.gz); [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- Contrast case: the Bundestag Enquete-Kommission's Adhocracy instance (not LiquidFeedback) deactivated delegations after an expert warned they could inflate weight. Open registration there allowed multiple accounts. — [LDJ Issue 1](https://liquid-democracy-journal.org/issue/1/The_Liquid_Democracy_Journal-Issue001-02-Five_years_of_Liquid_Democracy_in_Germany.html)
- Algorithmic redesigns:
  - Mar 2013: Harmonic Weighting and Proportional Runoff, for minorities and clones.
  - v4.0 (2017): revised snapshot system.
  - v4.2.0 (2020): unused snapshots deleted immediately; fixed a bug where non-accepted issues stayed open after admission.
  - Dynamic area quorum and `min_admission_time`: present in v4.2. — [history](https://liquidfeedback.com/en/history.html); [core page](https://www.public-software-group.org/liquid_feedback_core); [core.sql](https://www.public-software-group.org/liquid_feedback_core)
- Civic participation (LiquidFriesland): participation was low, at about 0.1% of the population. Politicians stayed out, and the administration gave feedback late. — [LDJ Issue 2](https://liquid-democracy-journal.org/issue/2/The_Liquid_Democracy_Journal-Issue002-07-LD_for_Civic_Participation_-_A_View_on_LiquidFriesland.html)

### Inferences
- For another system's delegated-voting design, LiquidFeedback's tested answers are:
  - layered scopes with most-specific-wins and explicit opt-out
  - per-issue automatic suspension on any direct action
  - weight resolved backwards from actual voters, so no infinite loops and no phantom weight
  - pinned snapshots at phase ends for quorum decisions
  - activity-based expiry plus periodic re-confirmation instead of weight caps or decay
  - fully public delegations and ballots, with ballots hidden only until close
- The designers firmly reject caps, chain-length limits, decay and automatic redistribution. Critics, such as the super-voter literature, would contest this. The association's own empirical rebuttals are published by the designers themselves.

### Gaps
- I found no primary-source account of the Pirate Party's later decline in LiquidFeedback use (2013+), the SMV debate, or the famous individual "super-delegates". The search found nothing reliable linking specific named members.
- I did not read the full texts of the 2025/2026 papers. The claims above come from the association's news summaries.
- I found no evidence of any LiquidFeedback version adding a delegation weight cap.
