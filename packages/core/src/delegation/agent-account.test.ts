import type { Delegation } from "@metamask/smart-accounts-kit";
import { describe, expect, it } from "vitest";

import { intuitionMainnet, intuitionTestnet } from "../intuition/network";
import {
  buildDeployAgentAccountCall,
  buildDisableCeilingCall,
  deriveAgentAccount,
} from "./agent-account";
import { FRAMEWORK } from "./framework";
import { deriveVotingAccount } from "./voting-account";

/** The wallet of private key 0x11…11, and its agent account as the agent skill derives it (its `test/quest.test.ts`). */
const WALLET = "0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A";
const SKILL_DERIVED = "0x34BF23201292E5fA3a88c32bb906c73B1B4EAE17";

describe("the agent account", () => {
  it("sits at the address the agent skill derives, on both chains", async () => {
    for (const chain of [intuitionTestnet, intuitionMainnet]) {
      const account = await deriveAgentAccount(chain.id, WALLET);
      expect(account.address).toBe(SKILL_DERIVED);
    }
  });

  it("is apart from the wallet's voting account, the same contract with the same owner", async () => {
    const [agent, voting] = await Promise.all([
      deriveAgentAccount(intuitionTestnet.id, WALLET),
      deriveVotingAccount(intuitionTestnet.id, WALLET),
    ]);
    expect(agent.address).not.toBe(voting.address);
  });

  it("is deployed through the framework's factory", async () => {
    const account = await deriveAgentAccount(intuitionTestnet.id, WALLET);
    expect(buildDeployAgentAccountCall(account)).toEqual({
      to: FRAMEWORK.simpleFactory,
      data: account.factoryData,
      value: 0n,
    });
  });

  it("lets only the wallet that signed a ceiling disable it", () => {
    const ceiling: Delegation = {
      delegate: SKILL_DERIVED,
      delegator: WALLET,
      authority: `0x${"ff".repeat(32)}`,
      caveats: [],
      salt: "0x01",
      signature: "0x",
    };
    expect(buildDisableCeilingCall(ceiling, WALLET).to).toBe(
      FRAMEWORK.delegationManager,
    );
    expect(() => buildDisableCeilingCall(ceiling, SKILL_DERIVED)).toThrow(
      "did not sign this ceiling",
    );
  });
});
