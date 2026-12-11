# Agent delegation account: a member's agent, with limits set in the profile

**Status:** decided (user, 2026-12-10), built, and run once on testnet 13579 with a real wallet
and a real agent (2026-12-10, with pasted codes). ADRs 0101-0105. Brainstorm:
`spec/brainstorm/agent-account.html` (option A3a).

## Flow

1. Profile, "Agent" card, "Add an agent": copy the prompt. It is the only thing the member copies.
2. Terminal, with the member's coding agent and the skill `intuition-box/dao-agent-skill`: the
   agent creates its key (OWS), the member chooses the ceilings and signs them with their own key
   (EIP-7702 upgrade included).
3. The skill opens the profile with the setup (ADR 0104). The member sets the limits and signs
   with the wallet; the profile sends them to the agent, which can act.
4. Later: change the limits, stop or remove the agent from the profile; the member tells the
   agent, which opens the profile and takes the new limits.
5. When the agent cannot open the page or cannot be reached: the pasted codes of ADR 0103.

The profile shows two cards: **Agent** (key, limits in force, stop, remove) in the top row, and
**Agent delegation account** (address, owner, ceilings) with the accounts, shown once an agent is
set up.

## Built

- Core: `agent-account.ts`, `agent-permissions.ts`, `agent-store.ts`, with unit tests and a fork
  test of 13579 (`agent-account.fork.test.ts`, run with `FORK_RPC_URL`).
- App: the card, its settings, the two prompts, the hook `use-agent-account.ts`, with tests.
- Skill (branch `feat/quest-agent-setup`): `sign-eoa --via-account`, `setup-code`, `import-link`,
  acting through the pair, `status`, `revoke`, the guide `operations/agent-setup-quest.md`.
- Checked across the two repositories: the same agent delegation account address, a setup code of the skill
  read by the app, a link code of the app accepted by the skill's checks.

## Found in the run of 2026-12-10

- The whole flow worked: setup, two agent links signed with MetaMask for an upgraded wallet, a
  vote cast by the agent as the wallet.
- Right after its EIP-7702 upgrade, the chain refused every transaction from the wallet (the
  node answers "nonce too high" for the next nonce and "nonce too low" for the one before). The
  agent's own transactions pass. So the skill now creates the agent delegation account during
  setup, and "Stop" and "Remove", which are wallet transactions, are not yet proven with a real
  wallet. To report to the node operators.

## Docs

Written 2026-12-11: the member's pages in `apps/web/content/docs/agent/` (what it is, the setup,
change, stop and remove, the agent signer, risks and known limits), the reference page
`how-it-works/agent.mdx`, and the agent key on the security pages. They mark as not proven what
the list below holds.

## Not done

- A run of the hand-over (ADR 0104) with a real browser and agent, on each browser.
- "Change limits", "Stop the agent" and "Remove" with a real wallet (see above).
- The agent as a signer of the delegation account (ADR 0105): the "Add my agent as a signer"
  action is built and unit-tested; not run on testnet with a real wallet. The skill's side
  (checking new carried voices, relaying with the member's yes) is in its repository.
- An upgraded wallet as signer of a new delegation account (ADR 0101, consequences).
- Mainnet.
