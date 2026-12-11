import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  createWalletClient,
  getAddress,
  http,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { intuitionTestnet } from "../intuition/network";
import { ceilingOf } from "../test/agent-ceiling";
import {
  buildAgentLink,
  decodeLinkCode,
  decodeSetupCode,
  encodeLinkCode,
  encodeSetupCode,
  readAgentLink,
  signAgentLink,
  type AgentScope,
  type AgentSetup,
} from "./agent-permissions";
import { FRAMEWORK } from "./framework";
import { signDelegation, type SignedDelegation } from "./signing";

const CHAIN = intuitionTestnet.id;
const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const ACCOUNT: Address = getAddress(
  "0x00000000000000000000000000000000000000ac",
);
const NOW = 1_800_000_000n;
const YEAR = 365n * 86_400n;
const MONTH = 30n * 86_400n;
const SALT: Hex = `0x${"22".repeat(32)}`;

const wallet = privateKeyToAccount(generatePrivateKey());
const agent = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const clientOf = (account: typeof wallet) =>
  createWalletClient({
    account,
    chain: intuitionTestnet,
    // signing typed data with a local account sends nothing
    transport: http("http://127.0.0.1:1"),
  });
const walletClient = clientOf(wallet);

const expected = {
  chainId: CHAIN,
  wallet: wallet.address,
  account: ACCOUNT,
  multivault: MULTIVAULT,
};

const signedCeiling = (
  scope: AgentScope,
  change: Partial<Parameters<typeof ceilingOf>[0]> = {},
  signer = walletClient,
) =>
  signDelegation(
    signer,
    ceilingOf({
      scope,
      wallet: wallet.address,
      account: ACCOUNT,
      agent: agent.address,
      multivault: MULTIVAULT,
      cap: parseEther("5"),
      expiresAt: NOW + YEAR,
      salt: SALT,
      ...change,
    }),
    CHAIN,
  );

const codeOf = (ceilings: SignedDelegation[], change: object = {}) =>
  encodeSetupCode({
    chainId: CHAIN,
    wallet: wallet.address,
    agent: agent.address,
    account: ACCOUNT,
    // only the delegations travel in a code: the rest is read back from them
    ceilings: ceilings.map((delegation) => ({
      scope: "positions",
      delegation,
      cap: null,
      expiresAt: null,
    })),
    ...change,
  });

const setupOf = async (scopes: AgentScope[]): Promise<AgentSetup> => {
  const ceilings = await Promise.all(scopes.map((s) => signedCeiling(s)));
  const result = await decodeSetupCode(codeOf(ceilings), expected);
  if (!result.ok) throw new Error(result.fault);
  return result.setup;
};

describe("decodeSetupCode", () => {
  it("reads the ceilings the skill signed, with their scope, cap and expiry", async () => {
    const setup = await setupOf(["positions", "create"]);
    expect(setup.agent).toBe(agent.address);
    expect(setup.ceilings.map((c) => [c.scope, c.cap, c.expiresAt])).toEqual([
      ["positions", parseEther("5"), NOW + YEAR],
      ["create", parseEther("5"), NOW + YEAR],
    ]);
  });

  it("reads a ceiling the member left without cap or expiry", async () => {
    const ceiling = await signedCeiling("create", {
      cap: null,
      expiresAt: null,
    });
    const result = await decodeSetupCode(codeOf([ceiling]), expected);
    expect(result).toMatchObject({
      ok: true,
      setup: { ceilings: [{ scope: "create", cap: null, expiresAt: null }] },
    });
  });

  it.each([
    ["anything else", "hello", "not-a-code"],
    ["a link code", "quest-agent-link.v1.e30", "not-a-code"],
    ["broken base64", "quest-agent-setup.v1.%%%", "not-a-code"],
  ])("refuses %s", async (_name, code, fault) => {
    expect(await decodeSetupCode(code, expected)).toEqual({ ok: false, fault });
  });

  it("refuses a code for another chain, wallet or agent account", async () => {
    const code = codeOf([await signedCeiling("positions")]);
    expect(await decodeSetupCode(code, { ...expected, chainId: 1155 })).toEqual(
      { ok: false, fault: "wrong-chain" },
    );
    expect(
      await decodeSetupCode(code, { ...expected, wallet: other.address }),
    ).toEqual({ ok: false, fault: "wrong-wallet" });
    expect(
      await decodeSetupCode(code, { ...expected, account: other.address }),
    ).toEqual({ ok: false, fault: "wrong-account" });
  });

  it("refuses the wallet itself as the agent", async () => {
    const code = codeOf([await signedCeiling("positions")], {
      agent: wallet.address,
    });
    expect(await decodeSetupCode(code, expected)).toEqual({
      ok: false,
      fault: "agent-is-wallet",
    });
  });

  it("refuses a ceiling whose redeemer is not the agent", async () => {
    const ceiling = await signedCeiling("positions", { agent: other.address });
    expect(await decodeSetupCode(codeOf([ceiling]), expected)).toEqual({
      ok: false,
      fault: "wrong-redeemer",
    });
  });

  it("refuses a ceiling on another contract", async () => {
    const ceiling = await signedCeiling("positions", {
      multivault: other.address,
    });
    expect(await decodeSetupCode(codeOf([ceiling]), expected)).toEqual({
      ok: false,
      fault: "wrong-contract",
    });
  });

  it("refuses a positions ceiling whose receiver is not the wallet", async () => {
    const built = ceilingOf({
      scope: "positions",
      wallet: other.address,
      account: ACCOUNT,
      agent: agent.address,
      multivault: MULTIVAULT,
      cap: null,
      expiresAt: null,
      salt: SALT,
    });
    // the receiver pin names someone else, under the wallet's own signature
    const ceiling = await signDelegation(
      walletClient,
      { ...built, delegator: wallet.address },
      CHAIN,
    );
    expect(await decodeSetupCode(codeOf([ceiling]), expected)).toEqual({
      ok: false,
      fault: "wrong-receiver",
    });
  });

  it("refuses a ceiling with a caveat it does not know, or without a redeemer", async () => {
    const good = await signedCeiling("positions");
    const extra = await signDelegation(
      walletClient,
      {
        ...good,
        caveats: [
          ...good.caveats,
          { enforcer: other.address, terms: "0x", args: "0x" },
        ],
      },
      CHAIN,
    );
    const open = await signDelegation(
      walletClient,
      { ...good, caveats: good.caveats.slice(0, -1) },
      CHAIN,
    );
    for (const ceiling of [extra, open])
      expect(await decodeSetupCode(codeOf([ceiling]), expected)).toEqual({
        ok: false,
        fault: "unknown-ceiling",
      });
  });

  it("refuses a ceiling someone else signed, or changed after signing", async () => {
    const forged = await signedCeiling("positions", {}, clientOf(other));
    expect(await decodeSetupCode(codeOf([forged]), expected)).toEqual({
      ok: false,
      fault: "bad-signature",
    });
    const good = await signedCeiling("positions");
    const widened = {
      ...good,
      caveats: good.caveats.map((caveat) =>
        caveat.enforcer === FRAMEWORK.enforcers.nativeTokenTransferAmount
          ? { ...caveat, terms: `0x${"ff".repeat(32)}` as Hex }
          : caveat,
      ),
    };
    expect(await decodeSetupCode(codeOf([widened]), expected)).toEqual({
      ok: false,
      fault: "bad-signature",
    });
  });

  it("refuses two ceilings of one scope", async () => {
    const code = codeOf([
      await signedCeiling("positions"),
      await signedCeiling("positions", { salt: `0x${"33".repeat(32)}` }),
    ]);
    expect(await decodeSetupCode(code, expected)).toEqual({
      ok: false,
      fault: "scope-twice",
    });
  });
});

describe("buildAgentLink", () => {
  const limits = { cap: parseEther("1"), expiresAt: NOW + MONTH };

  it("goes from the agent account to the agent key, under its ceiling, with only what tightens", async () => {
    const setup = await setupOf(["positions"]);
    const [ceiling] = setup.ceilings;
    const link = buildAgentLink({
      setup,
      ceiling,
      limits: { ...limits, canWithdraw: false },
      now: NOW,
      salt: SALT,
    });
    expect(link.delegator).toBe(ACCOUNT);
    expect(link.delegate).toBe(agent.address);
    expect(link.authority).toBe(ceiling.delegation.hash);
    expect(link.caveats.map((c) => c.enforcer)).toEqual([
      FRAMEWORK.enforcers.allowedMethods,
      FRAMEWORK.enforcers.nativeTokenTransferAmount,
      FRAMEWORK.enforcers.timestamp,
    ]);
  });

  it("is read back with its limits, and travels in a link code", async () => {
    const setup = await setupOf(["positions", "create"]);
    const links = await Promise.all(
      setup.ceilings.map((ceiling) =>
        signAgentLink(
          walletClient,
          buildAgentLink({
            setup,
            ceiling,
            limits: { ...limits, canWithdraw: true },
            now: NOW,
          }),
          setup,
        ),
      ),
    );
    expect(readAgentLink(setup, links[0])).toMatchObject({
      scope: "positions",
      cap: parseEther("1"),
      expiresAt: NOW + MONTH,
      canWithdraw: true,
    });
    const decoded = decodeLinkCode(encodeLinkCode(setup, links), setup);
    expect(decoded?.map((l) => [l.scope, l.delegation.hash])).toEqual([
      ["positions", getDelegationHashOffchain(links[0])],
      ["create", getDelegationHashOffchain(links[1])],
    ]);
  });

  it("refuses limits wider than the ceiling", async () => {
    const setup = await setupOf(["positions", "create"]);
    const [positions] = setup.ceilings;
    const build = (
      ceiling: typeof positions,
      change: Partial<Parameters<typeof buildAgentLink>[0]["limits"]>,
    ) =>
      buildAgentLink({
        setup,
        ceiling,
        limits: { ...limits, canWithdraw: true, ...change },
        now: NOW,
      });
    expect(() => build(positions, { cap: parseEther("6") })).toThrow(
      "cannot exceed",
    );
    expect(() => build(positions, { expiresAt: NOW + 2n * YEAR })).toThrow(
      "cannot outlast",
    );
    expect(() => build(positions, { expiresAt: NOW })).toThrow("in the future");
    expect(() => build(positions, { cap: 0n })).toThrow("above zero");
  });

  it("is signed by the setup's wallet only, and only under one of its ceilings", async () => {
    const setup = await setupOf(["positions"]);
    const link = buildAgentLink({
      setup,
      ceiling: setup.ceilings[0],
      limits: { ...limits, canWithdraw: true },
      now: NOW,
    });
    expect(() => signAgentLink(clientOf(other), link, setup)).toThrow(
      "signed by that wallet",
    );
    expect(() =>
      signAgentLink(walletClient, { ...link, delegate: other.address }, setup),
    ).toThrow("Only an agent link");
    expect(() =>
      signAgentLink(walletClient, { ...link, authority: SALT }, setup),
    ).toThrow("Only an agent link");
  });

  it("does not read a link code of another agent, or one that widens", async () => {
    const setup = await setupOf(["positions"]);
    const link = await signAgentLink(
      walletClient,
      buildAgentLink({
        setup,
        ceiling: setup.ceilings[0],
        limits: { ...limits, canWithdraw: true },
        now: NOW,
      }),
      setup,
    );
    const code = encodeLinkCode(setup, [link]);
    expect(decodeLinkCode(code, { ...setup, agent: other.address })).toBeNull();
    // a link naming a contract of its own is not one this app builds
    const odd: SignedDelegation = {
      ...link,
      caveats: [
        ...link.caveats,
        {
          enforcer: FRAMEWORK.enforcers.allowedTargets,
          terms: other.address,
          args: "0x",
        },
      ],
    };
    expect(readAgentLink(setup, odd)).toBeNull();
  });

  it("ignores the withdrawals choice on a scope that has none", async () => {
    const result = await decodeSetupCode(
      codeOf([await signedCeiling("create")]),
      expected,
    );
    if (!result.ok) throw new Error(result.fault);
    const [ceiling] = result.setup.ceilings;
    const link = buildAgentLink({
      setup: result.setup,
      ceiling,
      limits: { cap: null, expiresAt: NOW + 86_400n, canWithdraw: false },
      now: NOW,
    });
    expect(
      link.caveats.some(
        (c) => c.enforcer === FRAMEWORK.enforcers.allowedMethods,
      ),
    ).toBe(false);
  });
});
