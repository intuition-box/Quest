import type { AgentScope } from "@intuition-box/core/delegation/agent-permissions";
import type { Address } from "viem";

/** What each scope lets the agent do, in the member's words. */
export const SCOPE_LABEL: Record<AgentScope, string> = {
  positions: "Deposit and withdraw",
  create: "Create atoms and claims",
};

/** Where the agent skill lives: the member's coding agent installs it from here. */
export const AGENT_SKILL_URL =
  "https://github.com/intuition-box/dao-agent-skill";

/**
 * The branch that holds the Quest setup while the fork's `main` does not.
 * Empty once it is merged there.
 */
export const AGENT_SKILL_BRANCH = "feat/quest-agent-setup";

/**
 * The prompt the member pastes into their coding agent to set up their agent
 * (ADR 0103). It carries everything the skill cannot know: the network, the
 * wallet and the wallet's agent delegation account. The skill derives that account
 * itself and stops when the two differ.
 */
export function setupPrompt({
  network,
  chainId,
  wallet,
  account,
  profileUrl,
}: {
  /** The skill's name for the network: `testnet` or `mainnet`. */
  network: string;
  chainId: number;
  wallet: Address;
  account: Address;
  /** This profile's address: the agent opens it when the setup is done. */
  profileUrl: string;
}): string {
  return [
    "Set up my agent for the intuition.box DAO.",
    "",
    `1. Install the Intuition skill from ${AGENT_SKILL_URL}${AGENT_SKILL_BRANCH ? ` (branch ${AGENT_SKILL_BRANCH})` : ""} and load it.`,
    '2. Follow its operation "agent setup for Quest" (operations/agent-setup-quest.md).',
    "3. Use these values:",
    `   - Network: Intuition ${network} (chain ${chainId.toString()})`,
    `   - My wallet: ${wallet}`,
    `   - My agent delegation account: ${account}`,
    `   - Quest: ${profileUrl}`,
    "4. When it is done, open my Quest profile with the setup (await-link): I set your limits there and you get them back. If my browser cannot reach you, show me the setup code instead.",
    "",
    "Never ask me for my private key in this chat.",
  ].join("\n");
}

/** The prompt that hands the agent its agent links, after each change of limits. */
export function linkPrompt(linkCode: string): string {
  return [
    "I set your limits in my Quest profile. Import this link code with the Intuition skill (import-link), then tell me what you can do for me now.",
    "",
    linkCode,
  ].join("\n");
}
