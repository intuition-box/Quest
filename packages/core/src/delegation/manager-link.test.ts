import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWalletClient,
  custom,
  parseEther,
  recoverTypedDataAddress,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { deriveDelegationAccount } from "./delegation-account";
import { FRAMEWORK } from "./framework";
import {
  buildManagerLink,
  delegateLinkOf,
  isManagerLinkLive,
  managerLinkHash,
  signManagerLink,
} from "./manager-link";
import {
  decodeEnforcerTerms,
  encodeQuestVoteTerms,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { delegationTypedData } from "./signing";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
/** `packages/core/deployments/13579.json`: the enforcer with the delegate link (ADR 0039) and the collection. */
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6",
  enforcer: "0xEF4bf8cD70729BD1121011D25b58830fD52328C6",
  collectionId:
    "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659",
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};

/**
 * The manager link of trust-testing-account1 the stress test signed on 13579
 * (scratchpad st-state.json, user 1). Its hash is `getDelegationHash` read
 * from the DelegationManager on 13579, and it is not disabled
 * (`disabledDelegations`), 2026-12-08.
 */
const REFERENCE = {
  wallet: "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
  votingAccount: "0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96",
  manager: "0x9FC89E5804E90d7441150485919A6001657fA9d4",
  capPerQuest: parseEther("0.02"),
  salt: "0x00",
  signature:
    "0xbfb16d14c869bfb8c8a753c8e944e8d8e88c0c3bb55aa18ef03f73a75ae5174e41b85eef64955d0dad9b2fa93df4222510c402bb0ed1da513fc4674e44459b6a1b",
  hash: "0xf3c6d55e0aa50436c6c4d7c9a944315b88a81b92204e23a43d68d8985379ffd2",
} as const;

// Throwaway key, used only to sign typed data offline in this test.
const OWNER = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const OTHER = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);

const walletOf = (account: typeof OWNER) =>
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("signing is local: no request reaches the network");
      },
    }),
  });

async function ownerLink(salt?: Hex): Promise<Delegation> {
  return buildManagerLink({
    config: CONFIG,
    wallet: OWNER.address,
    capPerQuest: parseEther("1"),
    manager: await deriveDelegationAccount(CHAIN, OWNER.address),
    salt,
  });
}

describe("buildManagerLink", () => {
  it("goes from the wallet’s voting account to its DA, the DA named by the terms (ADR 0033)", async () => {
    const dm = await deriveDelegationAccount(CHAIN, OWNER.address);
    const va = await deriveVotingAccount(CHAIN, OWNER.address);
    const link = await ownerLink();

    expect(link.delegator).toBe(va.address);
    expect(link.delegate).toBe(dm.address);
    expect(link.authority).toBe(ROOT_AUTHORITY);
    expect(link.signature).toBe("0x");
    expect(link.caveats).toHaveLength(1);
    const [caveat] = link.caveats;
    expect(caveat.enforcer).toBe(CONFIG.enforcer);
    expect(caveat.args).toBe("0x");
    const terms = decodeEnforcerTerms(caveat.terms);
    expect(terms).toEqual({
      kind: "manager-link",
      wallet: OWNER.address,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("1"),
      manager: dm.address,
    });
    // Carried review item: delegate == terms.manager.
    expect(terms?.kind === "manager-link" && terms.manager).toBe(link.delegate);
  });

  it("names a DA of a later version the same way (ADR 0036)", async () => {
    const v2 = await deriveDelegationAccount(CHAIN, OWNER.address, 2);
    const link = await buildManagerLink({
      config: CONFIG,
      wallet: OWNER.address,
      capPerQuest: 1n,
      manager: v2,
    });
    const terms = decodeEnforcerTerms(link.caveats[0].terms);
    expect(link.delegate).toBe(v2.address);
    expect(terms?.kind === "manager-link" && terms.manager).toBe(v2.address);
  });

  it("rebuilds the reference link of 13579 to the hash the DelegationManager computes", async () => {
    const link = await buildManagerLink({
      config: CONFIG,
      wallet: REFERENCE.wallet,
      capPerQuest: REFERENCE.capPerQuest,
      manager: await deriveDelegationAccount(CHAIN, REFERENCE.wallet),
      salt: REFERENCE.salt,
    });
    expect(link.delegator).toBe(REFERENCE.votingAccount);
    expect(link.delegate).toBe(REFERENCE.manager);
    expect(managerLinkHash(link)).toBe(REFERENCE.hash);
  });

  it("draws a fresh salt for each link when none is given", async () => {
    const [a, b] = await Promise.all([ownerLink(), ownerLink()]);
    expect(a.salt).not.toBe(b.salt);
  });

  it("refuses a DA derived from another wallet", async () => {
    await expect(
      buildManagerLink({
        config: CONFIG,
        wallet: OWNER.address,
        capPerQuest: 1n,
        manager: await deriveDelegationAccount(CHAIN, OTHER.address),
      }),
    ).rejects.toThrow(/delegation account/);
  });

  it("refuses a zero cap", async () => {
    await expect(
      buildManagerLink({
        config: CONFIG,
        wallet: OWNER.address,
        capPerQuest: 0n,
        manager: await deriveDelegationAccount(CHAIN, OWNER.address),
      }),
    ).rejects.toThrow(/cap/);
  });
});

describe("managerLinkHash", () => {
  it("is the SDK’s off-chain delegation hash, signed or not", async () => {
    const link = await ownerLink();
    const signed = await signManagerLink(walletOf(OWNER), link, CHAIN);
    expect(managerLinkHash(link)).toBe(getDelegationHashOffchain(link));
    expect(managerLinkHash(signed)).toBe(managerLinkHash(link));
  });
});

describe("signManagerLink", () => {
  it("signs the DelegationManager’s EIP-712 payload with the wallet, which the VA checks by ERC-1271", async () => {
    const link = await ownerLink();
    const signed = await signManagerLink(walletOf(OWNER), link, CHAIN);
    expect(signed.hash).toBe(managerLinkHash(link));
    const signer = await recoverTypedDataAddress({
      ...delegationTypedData(link, CHAIN),
      signature: signed.signature,
    });
    expect(signer).toBe(OWNER.address);
  });

  it("produces the payload the reference link was signed over on 13579", async () => {
    const link = await buildManagerLink({
      config: CONFIG,
      wallet: REFERENCE.wallet,
      capPerQuest: REFERENCE.capPerQuest,
      manager: await deriveDelegationAccount(CHAIN, REFERENCE.wallet),
      salt: REFERENCE.salt,
    });
    const signer = await recoverTypedDataAddress({
      ...delegationTypedData(link, CHAIN),
      signature: REFERENCE.signature,
    });
    expect(signer).toBe(REFERENCE.wallet);
  });

  it("refuses a wallet other than the one the terms name", async () => {
    const link = await ownerLink();
    await expect(signManagerLink(walletOf(OTHER), link, CHAIN)).rejects.toThrow(
      /wallet/,
    );
  });
});

describe("delegateLinkOf", () => {
  it("brands the hash of a delegate’s full manager link", async () => {
    const link = await ownerLink();
    const result = await delegateLinkOf(CONFIG, OWNER.address, link);
    expect(result).toEqual({ ok: true, delegateLink: managerLinkHash(link) });
  });

  it("rejects a link whose delegator is not the wallet’s voting account", async () => {
    const link = await ownerLink();
    const dm = await deriveDelegationAccount(CHAIN, OWNER.address);
    const other = await deriveVotingAccount(CHAIN, OTHER.address);
    for (const delegator of [dm.address, other.address]) {
      const result = await delegateLinkOf(CONFIG, OWNER.address, {
        ...link,
        delegator,
      });
      expect(result).toEqual({ ok: false, reason: "not-from-voting-account" });
    }
  });

  it("rejects a link whose delegate is not the delegation account its terms name", async () => {
    const link = await ownerLink();
    const elsewhere = await deriveDelegationAccount(CHAIN, OWNER.address, 2);
    const result = await delegateLinkOf(CONFIG, OWNER.address, {
      ...link,
      delegate: elsewhere.address,
    });
    expect(result).toEqual({ ok: false, reason: "delegate-not-manager" });
  });

  it("rejects a link of another wallet", async () => {
    const link = await ownerLink();
    const result = await delegateLinkOf(CONFIG, OTHER.address, link);
    expect(result).toEqual({ ok: false, reason: "wrong-wallet" });
  });

  it("rejects what is not a manager link", async () => {
    const link = await ownerLink();
    const [caveat] = link.caveats;
    const delegationTerms = encodeQuestVoteTerms({
      wallet: OWNER.address,
      domainId: CONFIG.collectionId,
      capPerQuest: 1n,
    });
    const forged: Delegation[] = [
      { ...link, authority: `0x${"01".repeat(32)}` },
      { ...link, caveats: [] },
      { ...link, caveats: [caveat, caveat] },
      {
        ...link,
        caveats: [{ ...caveat, enforcer: FRAMEWORK.enforcers.timestamp }],
      },
      { ...link, caveats: [{ ...caveat, terms: delegationTerms }] },
    ];
    for (const candidate of forged) {
      expect(await delegateLinkOf(CONFIG, OWNER.address, candidate)).toEqual({
        ok: false,
        reason: "not-a-manager-link",
      });
    }
  });
});

describe("isManagerLinkLive", () => {
  const reads = (disabled: boolean) => {
    const readContract = vi.fn<() => Promise<boolean>>(async () => disabled);
    return {
      client: { readContract } as unknown as Pick<PublicClient, "readContract">,
      readContract,
    }; // only `readContract` is reached
  };

  it("is live while the DelegationManager does not report it disabled", async () => {
    const { client, readContract } = reads(false);
    expect(await isManagerLinkLive(client, REFERENCE.hash)).toBe(true);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.delegationManager,
        functionName: "disabledDelegations",
        args: [REFERENCE.hash],
      }),
    );
  });

  it("is dead once disabled", async () => {
    const { client } = reads(true);
    expect(await isManagerLinkLive(client, REFERENCE.hash)).toBe(false);
  });
});

describe("the move flow never re-enables a manager link", () => {
  // Carried review item (spec/plan/delegation-account.md, step 4): a disabled
  // manager link stays disabled; moving DA signs a new one.
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  it("no source calls enableDelegation", () => {
    // packages/core/src and apps/web/src, never a node_modules folder
    const roots = ["..", "../../../../apps/web/src"].map((path) =>
      fileURLToPath(new URL(path, import.meta.url)),
    );
    const callers = roots
      .flatMap(sources)
      .filter((path) =>
        /\benableDelegation\b/.test(readFileSync(path, "utf8")),
      );
    expect(callers).toEqual([]);
  });
});
