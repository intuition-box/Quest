# The State of Liquid Democracy (2025–2026)

*Deep-research synthesis · compiled 2026-06-27 · five parallel research streams, ~110 sources*

---

## Executive summary

Liquid democracy — letting each person either vote directly **or** delegate their (revocable, transitive) vote to someone they trust — has not died, but its center of gravity has moved twice. The **political-party era** (German Pirate Party + LiquidFeedback, ~2010–2015) peaked and collapsed. The **civic-tech era** that followed largely dropped strict vote-delegation in favor of deliberation tools. Today the most active real-world delegation-at-scale is in **blockchain/DAO governance**, and the most active *theory* is in **computational social choice**. A recurring, cross-era finding is striking: every deployment — Pirate Party, Italy's Rousseau, and now DAOs — reproduces the same pathologies (super-voters, <10–30% participation, "lazy delegation," accountability gaps). The genuinely new 2024–2026 work (futarchy, AI delegates, quadratic/conviction hybrids, the Plurality movement) is mostly a reaction *against* pure liquid democracy rather than a revival of it.

**Bottom line on "who's working on it":** almost nobody is building *pure* liquid democracy anymore. The action is (1) a prolific academic cluster formalizing when delegation helps or hurts; (2) DAO governance teams and tooling startups running one-hop delegation at scale; and (3) a deliberation/Plurality movement that has moved past delegation entirely.

---

## 1. What it is, and a compressed history

- **Definition.** Liquid democracy (a.k.a. delegative democracy/voting) is "a form of proxy voting, whereby an electorate engages in collective decision-making through direct participation and dynamic representation." Its defining feature vs. ordinary proxy voting is **metadelegation** — proxies can re-delegate votes they received, forming chains — and delegations are **revocable at any time** and can be issue-specific. [Wikipedia: Liquid democracy]
- **Roots.** Transferable-vote ideas trace to Lewis Carroll (C.L. Dodgson), *Principles of Parliamentary Representation*, 1884; refined through Gordon Tullock (1967), James C. Miller (1969), and Rob Lanphier's revocable issue-delegation (1995). [Liquid Democracy Journal, Issue 5]
- **The modern framework.** Bryan Ford's draft *Delegative Democracy* (15 May 2002) added **transitivity** and six principles (privacy, accountability, specialization via re-delegation); revisited 2014. Never formally published but canonical. [bford.info]
- **The name** "liquid democracy" was popularized in Germany around the Pirate Party movement (~2010); no single coiner is reliably documented. [Liquid Democracy Journal]

---

## 2. The Pirate Party / LiquidFeedback era — the flagship that failed

- **LiquidFeedback** was built from Sept 2009 by **Jan Behrens, Axel Kistner, Andreas Nitsche, Björn Swierczek** (open source, MIT/X11). First deployed by Pirate Party Germany Berlin, Jan 2010. [liquidfeedback.com/history]
- A **privacy dispute** (identifiable votes) split the party; the four developers left in Jan 2011 and continued via the non-partisan **Interaktive Demokratie e.V. / Public Software Group e.V.** [Wikipedia: LiquidFeedback]
- **It failed in practice.** Only ~10% of members ever created accounts; an Oct 2012 North Rhine-Westphalia poll on a circumcision ban drew **20 votes**. Power concentrated in **super-delegates** (one Bamberg professor's "vote was like a decree"), driving members to disengage. [P2P Foundation; Kling et al., ICWSM 2015, arXiv:1503.07723]
- The party collapsed electorally (9% Berlin 2011 → 1.7% Berlin 2016, losing all seats) — though scandals/infighting, not just the software, drove this. [The New Republic]
- **Nuance worth keeping:** the Kling et al. study found super-voters actually behaved *responsibly* (often voting with the majority) — the *perception* of concentrated power was as damaging as its use.
- **Status today:** the software is still published but **deployments are dormant**; the latest notable development was a 2018 blockchain variant. Treat "actively maintained" cautiously — no recent release date confirmed.

---

## 3. Where the action moved: DAO / blockchain governance

This is the largest live deployment of delegative voting today — but it is almost entirely **one-hop "delegated voting," not true transitive liquid democracy.**

**Mechanisms**
- The **Compound model** (COMP, 2020) is the de facto standard: holders must `delegate()` (even to themselves) before tokens count; any holder can be a delegate; revocable; public records. Adopted by **Uniswap, Aave, ENS, Gitcoin, Arbitrum, Optimism** and dozens more. [ChainScore Labs]
- Implemented on-chain via **OpenZeppelin Governor + ERC20Votes** (`delegate` / `delegateBySig`), built to match Compound's GovernorAlpha/Bravo. [OpenZeppelin docs]
- **Most DAOs allow only a single delegation step** — true transitive/multi-hop delegation is rare on-chain (gas costs, cycles, Sybil risk, diffuse accountability). Claims of widespread "transitive delegation chains" appear aspirational/marketing. [TokenizationGovernance; Frontiers scoping review 2025]
- Conceptual framing: Mario Laul's "liquid delegation" distinguishes **liquid democracy** (equal citizenship) from **liquid plutocracy** (economic ownership), with multi-hop "meta-delegation." [Laul, Medium, Apr 2023]

**Notable protocol experiments**
- **Optimism** — bicameral: **Token House** (OP-delegated voting) + **Citizens' House** (attestation-based, *non-token*, runs Retroactive Public Goods Funding). The Citizens' House is the most notable **non-plutocratic** experiment among major DAOs.
- **MakerDAO/Sky** — paid "Recognized/Aligned Delegates" (~30 active).
- **Gitcoin** — 2025 revamp replaced "stewards" with a **5-seat professional delegate council**.
- **Arbitrum** — **~$1.5M/yr Delegate Incentive Program** to fight apathy (pays delegates meeting participation/transparency thresholds).
- **Uniswap** — considered boosting "underrepresented" delegates' voting power.
- **The trend:** professionalization — delegation is becoming a **compensated, professionalized role** (DAOplomats, PGov, StableLab, Flipside Governance).

**Tooling & people**
- **Agora** (Yitong Zhang) — governance tooling for Uniswap/Optimism/ENS; **acquired Boardroom** (governance data, ~2M tracked delegates) Jan 2025.
- **Snapshot** — dominant off-chain/gasless voting (~most major DAO votes), 60+ chains.
- **Karma** — delegate reputation dashboards on Snapshot (Optimism, Aave, dYdX, ENS).
- **Tally** (Dennison Bertram) — on-chain Governor tooling for 500+ DAOs — **shut down March 2026**, a possible sign of contraction in the governance-tooling market. *(Shutdown reported via an opinionated blog; verify against Tally's own announcement.)*

**The data is sobering** — the super-voter problem recurs exactly:
- Voting-power **Gini coefficients exceed 0.94, hitting 0.99 for Compound, ENS, Uniswap**; for ENS a single delegate controls ~⅓ of delegated power, 16 delegates exceed 50%. [Messias & Ide, arXiv:2510.05830, Oct 2025]
- Turnout often **<10%**; top 10% of token holders hold ~76% of voting power; one Chainalysis figure: 1% of holders held 90% of power across 10 major DAOs. [Frontiers scoping review 2025]

---

## 4. The academic / technical frontier (the most active builders right now)

Computational social choice is where liquid democracy is genuinely advancing. The field swung from pessimism to a more nuanced, structural understanding.

**The negative baseline**
- **Kahng, Mackenzie, Procaccia**, "Liquid Democracy: An Algorithmic Perspective" (AAAI 2018 / JAIR 2021): *local* delegation mechanisms cannot guarantee beating direct voting; a non-local one can.
- **Caragiannis & Micha**, "A Contribution to the Critique of Liquid Democracy" (IJCAI 2019): delegating to *less*-informed voters can sometimes help; natural local mechanisms can be worse than both direct voting and dictatorship.

**The super-voter fix**
- **Gölz, Kahng, Mackenzie, Procaccia**, "The Fluid Mechanics of Liquid Democracy" (WINE 2018 / ACM TEAC 2021): allow *multiple* candidate delegates and route votes to minimize max weight (confluent flow).
- **Viscous democracy** (Boldi et al. 2011) dampens weight per hop; **Armstrong, Alouf-Heffetz, Talmon**, "Optimizing Viscous Democracy" (2024, arXiv:2405.06698) show the optimal viscosity is context-dependent (10–20% accuracy gains when competence > 0.5).

**Rehabilitation (truth-tracking)**
- **Berinsky, Halpern, Halpern, Jadbabaie, Mossel, Procaccia, Revel**, "Tracking Truth with Liquid Democracy" (arXiv:2107.11868, rev. 2024): under realistic delegation models, LD *does* beat direct democracy.
- **Chatterjee, Gilbert, Schmid, Svoboda, Yeo**, "When is Liquid Democracy Possible? On the Manipulation of Variance" (PODC 2025): a precise structural answer — LD works iff local delegation preserves enough *variance*. (Notable crossover from distributed-computing theory.)

**Axiomatics, cycles, manipulation (2022–2025 wave)**
- **Utke & Schmidt-Kraepelin**, "Anonymous and Copy-Robust Delegations" (NeurIPS 2023) — resolves an anonymity vs. copy-robustness trade-off.
- **Brill, Delemazure, George, Lackner, Schmidt-Kraepelin**, "Liquid Democracy with Ranked Delegations" (AAAI 2022) — ranked backup delegates to handle cycles.
- **Christoff & Grossi** — logic / binary-aggregation analysis of delegation cycles & collective abstention.
- **Alouf-Heffetz, Talmon et al.** — "Controlling Delegations in Liquid Democracy" (AAMAS 2024) and "The Cost Perspective of Liquid Democracy" (AAAI 2025): election control by rewiring delegation arcs is NP-hard (reassuring for robustness).

**Behavioral reality check**
- **Campbell, Casella, de Lara, Mooers, Ravindran**, "Liquid Democracy: Two Experiments on Delegation in Voting" (NBER WP 30794, 2022; AEA 2026): people over-delegate; LD underperformed both universal voting *and* abstention in the lab.

**Active researcher map**
- **Ariel Procaccia (Harvard)** + Paul Gölz, Anson Kahng (Rochester), Daniel Halpern, Manon Revel — truth-tracking / fluid mechanics.
- **Markus Brill (Warwick/TU Berlin)** + Ulrike Schmidt-Kraepelin, Martin Lackner, Théo Delemazure — ranked/expressive delegation, axiomatics.
- **Ioannis Caragiannis (Aarhus)** + Evi Micha (USC) — the critique line.
- **Zoé Christoff & Davide Grossi (Groningen)** — logic, cycles, opinion diffusion.
- **Nimrod Talmon (Ben-Gurion)** + Shiri Alouf-Heffetz + Ben Armstrong (Waterloo) — *the most prolific 2024–2025 cluster* (viscosity, control, cost complexity).
- **Chatterjee/Schmid/Gilbert (ISTA)** — variance characterization.
- **Alessandra Casella (Columbia)** — experimental economics.
- **Bryan Ford (EPFL)** — original framework, still the conceptual anchor.

---

## 5. Civic-tech platforms — status check

| Platform | Origin | Status 2025–2026 | Liquid features? |
|---|---|---|---|
| **LiquidFeedback** | Public Software Group (DE) | Published, **deployments dormant** | Yes (the original) |
| **Democracy Earth / Sovereign** | Siri & Mancini | Foundation active; **Sovereign app dormant** (no release since 2020), pivoted to Proof of Humanity/UBI | Was yes |
| **DemocracyOS** | Buenos Aires, 2012 | **Defunct/dormant**; founders moved on | Limited |
| **Decidim** | Barcelona | **Very active** (v0.31.5, May 2026); added real **vote delegation/weighting** in the 0.31 Elections module | **Yes, new** |
| **Consul Democracy** | Madrid (Decide Madrid) | **Active, largest footprint** (250+ cities; v2.5.1 Jun 2026) | No (direct + participatory budgeting) |
| **adhocracy+** | Liquid Democracy e.V. (Berlin) | **Active** SaaS participation platform | Mostly deliberation now |
| **Pol.is** | Computational Democracy Project | **Active & growing** (US, Canada, Singapore, Finland…); AI-era resurgence | No (opinion mapping) |
| **vTaiwan / g0v** | Taiwan | **Revived 2023**, volunteer-run; central to Taiwan's AI Basic Act deliberation | No (deliberation) |
| **5 Star Movement / Rousseau** | Italy | Rousseau **dead** (2021 data split); replaced by lightly-used SkyVote | "Direct parliamentarianism" |
| **Google Votes** | Google internal | **Concluded** (with Google+); never externalized | Yes (research case study) |

**Key pattern:** *Pure transitive liquid democracy has no thriving major real-world deployment in 2025–2026.* What's alive is the broader participatory/deliberative stack (Decidim, Consul, Pol.is), where delegation appears as an *optional module*, not the core paradigm.

---

## 6. Criticisms & failures (the consistent verdict)

The same failure modes appear across wildly different contexts — strong evidence they're **structural, not incidental**:
1. **Super-voter / power concentration** — Pirate Party (2012) ≈ Uniswap/ENS Gini 0.99 (2025).
2. **Low participation / rational apathy** — <10–30% turnout everywhere; "lazy delegation" is cheaper than self-informing and delegations are sticky.
3. **Accountability gaps** — delegates can *strategically abstain* to dodge scrutiny. [Frontiers 2025]
4. **Attack surface** — Sybil attacks, vote-buying, delegation-chain manipulation; needs identity solutions that don't exist at scale.
5. **Empirical decision quality** — lab work (NBER 2022) found LD can make decisions *worse*.

**The defense is mostly theoretical:** Halpern et al., "In Defense of Liquid Democracy" (arXiv:2206.13904) and Butterworth & Booth (Cardiff) show *well-designed* mechanisms can avoid the worst outcomes — but these are existence proofs about designed systems, not evidence deployed systems behave well.

---

## 7. Emerging trends (2024–2026) — mostly *post*-liquid-democracy

- **AI delegates** — delegate your vote to a programmable AI agent. Aragon documents "autonomous voting agents"; Optimism tested AI governance tools. Adoption stats (e.g., "43% of DAOs use AI") are **vendor-sourced hype** — treat skeptically. A 2026 Carnegie analysis warns institutions lack capacity to govern AI-augmented deliberation (engagement-maximizing models, viewpoint loss, infrastructure capture).
- **Futarchy** (prediction-market governance, Robin Hanson ~2000) went live: **MetaDAO** (Solana), and an **Optimism 21-day experiment (Mar 2025)** — whose futarchy-selected projects *underperformed* the grants council, contradicting the markets. A cautionary first big test.
- **Hybrids** — quadratic + conviction + delegation (Element Finance, 1Hive's conviction voting). The genuinely new direction is *mixing* mechanisms, not pure delegation.
- **The Plurality movement** (Audrey Tang & Glen Weyl, *Plurality*, 2024) — explicitly moves *away* from vote-delegation toward bridging/consensus tools; implicitly concedes liquid democracy's limits.
- **Retroactive Public Goods Funding** governance is itself contested (Optimism's "Retro Funding" rename drew decentralization criticism).

**Recycled vs. genuinely new:** delegation, quadratic voting, futarchy, conviction voting, Polis are all old. What's actually 2024–2026 is (a) delegating to *AI agents*, (b) AI-assisted *deliberation synthesis* at scale, and (c) *live futarchy* experiments with measured (disappointing) outcomes.

---

## Caveats & reliability notes

- Several headline DAO statistics (turnout %, "43% use AI", Gini figures) come from **secondary/industry sources** and vary by snapshot date — directionally consistent (heavy concentration, low turnout) but treat exact numbers as approximate.
- **Tally's March 2026 shutdown** rests on an opinionated blog; verify against a primary announcement.
- **LiquidFeedback's** "still maintained" status and **DemocracyOS's** exact defunct date could not be pinned to a hard primary date.
- "Sequent" did not surface as a meaningful liquid-democracy actor — treat as minor/historical.
- Whether the Pirate Party's *electoral* collapse was caused by LiquidFeedback (vs. scandals) is genuinely contested.

## Open questions

1. Can any DAO make *true transitive* delegation work on-chain (cycles, gas, Sybil) at scale — or is one-hop the practical ceiling?
2. Do AI delegates fix lazy delegation or just relocate the concentration/capture problem to model providers?
3. Which *real* delegation graphs satisfy the variance/competence conditions that theory says make LD beat direct voting?
4. Will the professionalized, *paid*-delegate model (Arbitrum, Maker, Gitcoin) restore legitimacy or entrench a new oligarchy?

---

## Key sources

- Frontiers in Blockchain, "Delegated voting in DAOs: a scoping review" (June 2025) — https://www.frontiersin.org/journals/blockchain/articles/10.3389/fbloc.2025.1598283/full
- Messias & Ide, "Fairness in Token Delegation" (arXiv:2510.05830, Oct 2025)
- Gölz/Kahng/Mackenzie/Procaccia, "The Fluid Mechanics of Liquid Democracy" (arXiv:1808.01906)
- Kahng/Mackenzie/Procaccia, "Liquid Democracy: An Algorithmic Perspective" (JAIR 2021) — https://jair.org/index.php/jair/article/view/12261
- Berinsky/Halpern et al., "Tracking Truth with Liquid Democracy" (arXiv:2107.11868)
- Chatterjee et al., "When is Liquid Democracy Possible?" (PODC 2025, eprint 2025/745)
- Brill et al., "Liquid Democracy with Ranked Delegations" (AAAI 2022, arXiv:2112.07509)
- Halpern et al., "In Defense of Liquid Democracy" (arXiv:2206.13904)
- Campbell/Casella et al., "Two Experiments on Delegation" (NBER WP 30794)
- Kling et al., LiquidFeedback super-voter study (ICWSM 2015, arXiv:1503.07723)
- Liquid Democracy Journal, Issue 5 — Origins — https://liquid-democracy-journal.org/issue/5/
- Bryan Ford, "Delegative Democracy" (2002) — https://bford.info/2002/05/15/deleg/
- CoinDesk, "Agora acquires Boardroom" (Jan 2025)
- Carnegie Endowment, "AI-Enabled Deliberative Democracy" (May 2026)
- Tang & Weyl, *Plurality* — https://plurality.net/
- TIME, "Inside Audrey Tang's Plan…" (May 2024)
- Tokenization Governance / ChainScore Labs — DAO delegation primers
