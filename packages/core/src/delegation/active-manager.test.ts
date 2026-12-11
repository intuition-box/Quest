// @vitest-environment node
import {
  createWalletClient,
  custom,
  parseEther,
  verifyTypedData,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { MANAGER_VERSIONS } from "../quests/resolution";
import { activeManager, type ManagerLinkReader } from "./active-manager";
import {
  deriveDelegationAccount,
  type DelegationAccount,
} from "./delegation-account";
import { FRAMEWORK } from "./framework";
import {
  buildManagerLink,
  managerLinkHash,
  signManagerLink,
} from "./manager-link";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import { delegationTypedData, type SignedDelegation } from "./signing";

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

// Throwaway keys, used only to sign typed data offline in this test.
const OWNER_KEY = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const OTHER_KEY = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const OWNER = OWNER_KEY.address;
const OTHER = OTHER_KEY.address;

const walletOf = (account: PrivateKeyAccount) =>
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("signing is local: no request reaches the network");
      },
    }),
  });

/** The unsigned manager link of `wallet` to `manager`. */
function unsignedLink(
  manager: DelegationAccount,
  { wallet = OWNER, salt = "0x01" as Hex } = {},
) {
  return buildManagerLink({
    config: CONFIG,
    wallet,
    capPerQuest: parseEther("1"),
    manager,
    salt,
  });
}

/** A manager link of `wallet` to `manager`, signed by the wallet, as a reader would return it. */
async function link(
  manager: DelegationAccount,
  { wallet = OWNER, salt = "0x01" as Hex } = {},
): Promise<SignedDelegation> {
  const key = wallet === OTHER ? OTHER_KEY : OWNER_KEY;
  return signManagerLink(
    walletOf(key),
    await unsignedLink(manager, { wallet, salt }),
    CHAIN,
  );
}

/** A DelegationManager whose `disabledDelegations` is true for `disabled` hashes. */
function chainWith(disabled: Hex[] = []) {
  const readContract = vi.fn<
    (call: { args: readonly [Hex] }) => Promise<boolean>
  >(async ({ args }) => disabled.includes(args[0]));
  // the test wallets are EOAs: the client's check is the ECDSA recovery viem runs locally
  const verify = vi.fn<typeof verifyTypedData>(verifyTypedData);
  // only `readContract` (`disabledDelegations`) and `verifyTypedData` are reached
  const client = { readContract, verifyTypedData: verify } as unknown as Pick<
    PublicClient,
    "readContract" | "verifyTypedData"
  >;
  return { client, readContract, verify };
}

const ctxOf = (links: SignedDelegation[], disabled: Hex[] = []) => {
  const { client, readContract, verify } = chainWith(disabled);
  const managerLinksOf = vi.fn<ManagerLinkReader["managerLinksOf"]>(
    async () => links,
  );
  const links_: ManagerLinkReader = { managerLinksOf };
  return {
    ctx: { config: CONFIG, client, links: links_ },
    readContract,
    verify,
    managerLinksOf,
  };
};

describe("activeManager", () => {
  it("is DA v1 when the wallet has no manager link (ADR 0036: not onboarded yet)", async () => {
    const { ctx, managerLinksOf } = ctxOf([]);
    const result = await activeManager(ctx, OWNER);
    expect(managerLinksOf).toHaveBeenCalledWith(OWNER);
    expect(result).toEqual({
      kind: "default",
      manager: await deriveDelegationAccount(CHAIN, OWNER, 1),
    });
  });

  it("is the DA its one live manager link names, with that link’s delegateLink", async () => {
    const v1 = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const live = await link(v1);
    const { ctx, readContract } = ctxOf([live]);
    const result = await activeManager(ctx, OWNER);
    expect(result).toEqual({
      kind: "linked",
      manager: v1,
      link: live,
      delegateLink: managerLinkHash(live),
    });
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.delegationManager,
        functionName: "disabledDelegations",
        args: [managerLinkHash(live)],
      }),
    );
  });

  it("finds a link to DA v2 and names its version", async () => {
    const v2 = await deriveDelegationAccount(CHAIN, OWNER, 2);
    const live = await link(v2);
    const result = await activeManager(ctxOf([live]).ctx, OWNER);
    expect(result.kind).toBe("linked");
    if (result.kind !== "linked") return;
    expect(result.manager).toEqual(v2);
    expect(result.manager.version).toBe(2);
  });

  it("ignores a disabled link: the live one names the active DA", async () => {
    const v1 = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const v2 = await deriveDelegationAccount(CHAIN, OWNER, 2);
    const old = await link(v1);
    const current = await link(v2);
    const result = await activeManager(
      ctxOf([old, current], [managerLinkHash(old)]).ctx,
      OWNER,
    );
    expect(result).toMatchObject({
      kind: "linked",
      manager: v2,
      delegateLink: managerLinkHash(current),
    });
  });

  it("is DA v1 when the only link is disabled", async () => {
    const v2 = await deriveDelegationAccount(CHAIN, OWNER, 2);
    const old = await link(v2);
    const result = await activeManager(
      ctxOf([old], [managerLinkHash(old)]).ctx,
      OWNER,
    );
    expect(result).toEqual({
      kind: "default",
      manager: await deriveDelegationAccount(CHAIN, OWNER, 1),
    });
  });

  it("ignores a forged link not from the wallet’s voting account", async () => {
    const v2 = await deriveDelegationAccount(CHAIN, OWNER, 2);
    const forged = { ...(await link(v2)), delegator: OTHER };
    const result = await activeManager(ctxOf([forged]).ctx, OWNER);
    expect(result.kind).toBe("default");
  });

  it("ignores an unsigned link naming the wallet’s DA v2 (ADR 0036: only the wallet names its DA)", async () => {
    const unsigned = await unsignedLink(
      await deriveDelegationAccount(CHAIN, OWNER, 2),
    );
    const { ctx, verify } = ctxOf([
      { ...unsigned, hash: managerLinkHash(unsigned) },
    ]);
    const result = await activeManager(ctx, OWNER);
    expect(result.kind).toBe("default");
    expect(verify).toHaveBeenCalledWith(
      expect.objectContaining({ address: OWNER, signature: "0x" }),
    );
  });

  it("ignores a link to the wallet’s DA signed by another key", async () => {
    const v2 = await deriveDelegationAccount(CHAIN, OWNER, 2);
    const unsigned = await unsignedLink(v2);
    // OTHER signs the very payload the wallet would sign
    const signature = await OTHER_KEY.signTypedData(
      delegationTypedData(unsigned, CHAIN),
    );
    const result = await activeManager(
      ctxOf([{ ...unsigned, signature, hash: managerLinkHash(unsigned) }]).ctx,
      OWNER,
    );
    expect(result.kind).toBe("default");
  });

  it("ignores another wallet’s manager link handed in for this wallet", async () => {
    const theirs = await link(await deriveDelegationAccount(CHAIN, OTHER, 1), {
      wallet: OTHER,
    });
    const result = await activeManager(ctxOf([theirs]).ctx, OWNER);
    expect(result.kind).toBe("default");
  });

  it("ignores a link to an address that is none of the wallet’s DAs", async () => {
    const v1 = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const stranger: DelegationAccount = {
      ...v1,
      address: "0x000000000000000000000000000000000000dEaD" as Address,
    };
    const result = await activeManager(
      ctxOf([await link(stranger)]).ctx,
      OWNER,
    );
    expect(result.kind).toBe("default");
  });

  it(`ignores a link to a DA past v${MANAGER_VERSIONS}, the bound the resolution uses`, async () => {
    const beyond = await deriveDelegationAccount(
      CHAIN,
      OWNER,
      MANAGER_VERSIONS + 1,
    );
    const result = await activeManager(ctxOf([await link(beyond)]).ctx, OWNER);
    expect(result.kind).toBe("default");
  });

  it("reads the same link published twice as one", async () => {
    const v1 = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const live = await link(v1);
    const result = await activeManager(ctxOf([live, { ...live }]).ctx, OWNER);
    expect(result).toMatchObject({ kind: "linked", manager: v1 });
  });

  it("is ambiguous when two live links name different DAs: the tie rule is pending", async () => {
    const a = await link(await deriveDelegationAccount(CHAIN, OWNER, 1));
    const b = await link(await deriveDelegationAccount(CHAIN, OWNER, 2));
    const result = await activeManager(ctxOf([a, b]).ctx, OWNER);
    expect(result.kind).toBe("ambiguous");
    if (result.kind !== "ambiguous") return;
    expect(
      result.links.map((l) => l.manager.version).sort((a, b) => a - b),
    ).toEqual([1, 2]);
    expect(result.links.map((l) => l.delegateLink).sort()).toEqual(
      [managerLinkHash(a), managerLinkHash(b)].sort(),
    );
  });

  it("is ambiguous when two distinct live links name the same DA: their delegateLinks differ", async () => {
    const v1 = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const a = await link(v1, { salt: "0x01" });
    const b = await link(v1, { salt: "0x02" });
    const result = await activeManager(ctxOf([a, b]).ctx, OWNER);
    expect(result.kind).toBe("ambiguous");
  });
});
