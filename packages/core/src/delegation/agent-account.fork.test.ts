// @vitest-environment node
/**
 * Fork test: the agent account end to end (spec/plan/agent-account.md, ADRs
 * 0101-0103) on an anvil fork of Intuition testnet 13579, against the real
 * MultiVault, DelegationManager, EntryPoint, HybridDeleGator,
 * EIP7702StatelessDeleGator and enforcers.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8572 --hardfork prague
 *   FORK_RPC_URL=http://127.0.0.1:8572 bunx vitest run agent-account.fork
 *
 * The wallet is upgraded with a real EIP-7702 authorization, its ceiling is
 * built as the agent skill builds it, and the agent key redeems the chain
 * (agent link, then ceiling) itself, as the skill does.
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import { toDelegationStruct } from "@metamask/smart-accounts-kit/utils";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  http,
  parseAbi,
  parseAbiParameters,
  parseEther,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import { ceilingOf } from "../test/agent-ceiling";
import {
  buildDeployAgentAccountCall,
  buildDisableAgentLinksUserOp,
  buildDisableCeilingCall,
  deriveAgentAccount,
  readAgentAccountState,
  signAgentAccountUserOp,
  type AgentAccount,
} from "./agent-account";
import {
  buildAgentLink,
  decodeLinkCode,
  decodeSetupCode,
  encodeLinkCode,
  encodeSetupCode,
  isWalletUpgraded,
  readPermissionState,
  signAgentLink,
  type AgentLimits,
  type AgentSetup,
  type Ceiling,
} from "./agent-permissions";
import { loadQuestVoteEnforcer } from "./deployments";
import { FRAMEWORK } from "./framework";
import { signDelegation, type SignedDelegation } from "./signing";
import { keySubmitter, runUserOp } from "./user-operation";

const RPC = process.env.FORK_RPC_URL;
const CHAIN = intuitionTestnet.id;
/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

const CEILING_CAP = parseEther("5");
const LINK_CAP = parseEther("1");
const STAKE = parseEther("0.3");
const YEAR = 365n * 86_400n;
const MONTH = 30n * 86_400n;

const redeemAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);
const delegationArray = parseAbiParameters(
  "(address delegate, address delegator, bytes32 authority, (address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature)[]",
);
const MODE_SINGLE: Hex = `0x${"00".repeat(32)}`;

describe.skipIf(!RPC)(
  "agent account on a 13579 fork",
  { timeout: 600_000 },
  () => {
    const transport = () => http(RPC);
    let client: PublicClient;
    let multivault: Address;
    let term: Hex;
    let curveId: bigint;
    let now: bigint;

    const wallet = privateKeyToAccount(generatePrivateKey());
    const agent = privateKeyToAccount(generatePrivateKey());
    const stranger = privateKeyToAccount(generatePrivateKey());
    const walletClient = createWalletClient({
      account: wallet,
      chain: intuitionTestnet,
      transport: transport(),
    });

    let account: AgentAccount;
    let setup: AgentSetup;
    let ceiling: Ceiling;
    let link: SignedDelegation;

    const send = async (
      from: PrivateKeyAccount,
      call: { to: Address; data?: Hex; value?: bigint },
    ) => {
      const hash = await createWalletClient({
        account: from,
        chain: intuitionTestnet,
        transport: transport(),
      }).sendTransaction({ ...call, gas: GAS });
      return client.waitForTransactionReceipt({ hash });
    };

    /** `redeemer` redeems `chain` (leaf first) for one MultiVault call run as the wallet. */
    const redeem = (
      redeemer: PrivateKeyAccount,
      chain: SignedDelegation[],
      call: { data: Hex; value: bigint },
    ) =>
      send(redeemer, {
        to: FRAMEWORK.delegationManager,
        data: redeemData(chain, call),
      });

    const redeemData = (
      chain: SignedDelegation[],
      call: { data: Hex; value: bigint },
    ): Hex =>
      encodeFunctionData({
        abi: redeemAbi,
        functionName: "redeemDelegations",
        args: [
          [
            encodeAbiParameters(delegationArray, [
              chain.map((d) => toDelegationStruct(d)),
            ]),
          ],
          [MODE_SINGLE],
          [
            encodePacked(
              ["address", "uint256", "bytes"],
              [multivault, call.value, call.data],
            ),
          ],
        ],
      });

    /** Why the chain refuses `redeemer`'s call: the revert, read from a simulation. */
    const refusal = async (
      redeemer: PrivateKeyAccount,
      chain: SignedDelegation[],
      call: { data: Hex; value: bigint },
    ): Promise<string> => {
      try {
        await client.call({
          account: redeemer.address,
          to: FRAMEWORK.delegationManager,
          data: redeemData(chain, call),
          gas: GAS,
        });
      } catch (error) {
        return String(error);
      }
      return "no refusal";
    };

    const deposit = (assets: bigint, receiver: Address = wallet.address) => ({
      value: assets,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "deposit",
        args: [receiver, term, curveId, 0n],
      }),
    });

    const shares = () =>
      client.readContract({
        address: multivault,
        abi: multivaultV2Abi,
        functionName: "getShares",
        args: [wallet.address, term, curveId],
      });

    const signLink = async (limits: AgentLimits) =>
      signAgentLink(
        walletClient,
        buildAgentLink({ setup, ceiling, limits, now }),
        setup,
      );

    beforeAll(async () => {
      client = createPublicClient({
        chain: intuitionTestnet,
        transport: transport(),
      });
      const anvil = createTestClient({
        mode: "anvil",
        chain: intuitionTestnet,
        transport: transport(),
      });
      multivault = INTUITION_NETWORKS.testnet.multivault;
      const deployment = loadQuestVoteEnforcer(CHAIN, multivault);
      if (deployment.kind !== "deployed")
        throw new Error(`No deployment on 13579: ${deployment.kind}`);
      // any existing atom takes a deposit: the collection's "best of" predicate
      term = deployment.config.bestOfId;
      ({ defaultCurveId: curveId } = await client.readContract({
        address: multivault,
        abi: multivaultV2Abi,
        functionName: "getBondingCurveConfig",
      }));
      now = (await client.getBlock()).timestamp;
      for (const who of [wallet, agent, stranger])
        await anvil.setBalance({
          address: who.address,
          value: parseEther("20"),
        });
      account = await deriveAgentAccount(CHAIN, wallet.address);
    });

    it("upgrades the wallet with EIP-7702, the agent paying", async () => {
      expect(await isWalletUpgraded(client, wallet.address)).toBe(false);
      const authorization = await walletClient.signAuthorization({
        contractAddress: FRAMEWORK.eip7702DeleGatorImpl,
      });
      const hash = await createWalletClient({
        account: agent,
        chain: intuitionTestnet,
        transport: transport(),
      }).sendTransaction({
        to: wallet.address,
        authorizationList: [authorization],
        gas: GAS,
      });
      await client.waitForTransactionReceipt({ hash });
      expect(await isWalletUpgraded(client, wallet.address)).toBe(true);
    });

    it("reads the setup code the skill prints", async () => {
      const signed = await signDelegation(
        walletClient,
        ceilingOf({
          scope: "positions",
          wallet: wallet.address,
          account: account.address,
          agent: agent.address,
          multivault,
          cap: CEILING_CAP,
          expiresAt: now + YEAR,
          salt: `0x${"11".repeat(32)}`,
        }),
        CHAIN,
      );
      const code = encodeSetupCode({
        chainId: CHAIN,
        wallet: wallet.address,
        agent: agent.address,
        account: account.address,
        ceilings: [
          {
            scope: "positions",
            delegation: signed,
            cap: CEILING_CAP,
            expiresAt: now + YEAR,
          },
        ],
      });
      const result = await decodeSetupCode(code, {
        chainId: CHAIN,
        wallet: wallet.address,
        account: account.address,
        multivault,
      });
      if (!result.ok) throw new Error(result.fault);
      setup = result.setup;
      [ceiling] = setup.ceilings;
      expect(ceiling.cap).toBe(CEILING_CAP);
    });

    it("refuses the chain while the agent account does not exist", async () => {
      link = await signLink({
        cap: LINK_CAP,
        expiresAt: now + MONTH,
        canWithdraw: false,
      });
      expect(await readAgentAccountState(client, account)).toEqual({
        deployed: false,
      });
      const receipt = await redeem(
        agent,
        [link, ceiling.delegation],
        deposit(STAKE),
      );
      expect(receipt.status).toBe("reverted");
    });

    it("lets the agent deposit as the wallet once the account exists", async () => {
      // anyone deploys the counterfactual account: here a stranger, and after
      // the wallet's upgrade, which a MultiSigDeleGator would refuse (a signer with code)
      const deployed = await send(
        stranger,
        buildDeployAgentAccountCall(account),
      );
      expect(deployed.status).toBe("success");
      expect(await readAgentAccountState(client, account)).toEqual({
        deployed: true,
        isWalletOnly: true,
      });

      const [before, walletBefore] = await Promise.all([
        shares(),
        client.getBalance({ address: wallet.address }),
      ]);
      const receipt = await redeem(
        agent,
        [link, ceiling.delegation],
        deposit(STAKE),
      );
      expect(receipt.status).toBe("success");
      expect(await shares()).toBeGreaterThan(before);
      // the stake left the wallet, not the agent
      expect(await client.getBalance({ address: wallet.address })).toBe(
        walletBefore - STAKE,
      );
      // both the link and the ceiling counted it
      expect((await readPermissionState(client, link)).spent).toBe(STAKE);
      expect(
        (await readPermissionState(client, ceiling.delegation)).spent,
      ).toBe(STAKE);
    });

    it("round-trips the link code the member pastes to the agent", () => {
      const decoded = decodeLinkCode(encodeLinkCode(setup, [link]), setup);
      expect(decoded).toEqual([
        {
          scope: "positions",
          delegation: link,
          cap: LINK_CAP,
          expiresAt: now + MONTH,
          canWithdraw: false,
        },
      ]);
    });

    it("refuses anyone but the agent key as redeemer", async () => {
      // even with an agent link of its own, signed by the wallet, a stranger
      // is stopped by the ceiling's redeemer caveat
      const toStranger = await signDelegation(
        walletClient,
        {
          ...buildAgentLink({
            setup,
            ceiling,
            limits: { cap: null, expiresAt: now + MONTH, canWithdraw: true },
            now,
          }),
          delegate: stranger.address,
        },
        CHAIN,
      );
      const chain = [toStranger, ceiling.delegation];
      expect(await refusal(stranger, chain, deposit(STAKE))).toContain(
        "RedeemerEnforcer:unauthorized-redeemer",
      );
      const receipt = await redeem(stranger, chain, deposit(STAKE));
      expect(receipt.status).toBe("reverted");
    });

    it("refuses the ceiling without an agent link", async () => {
      // the agent is not the ceiling's delegate: it cannot use its full width
      const receipt = await redeem(agent, [ceiling.delegation], deposit(STAKE));
      expect(receipt.status).toBe("reverted");
    });

    it("refuses a deposit credited to someone else", async () => {
      expect(
        await refusal(
          agent,
          [link, ceiling.delegation],
          deposit(STAKE, agent.address),
        ),
      ).toContain("AllowedCalldataEnforcer:invalid-calldata");
      const receipt = await redeem(
        agent,
        [link, ceiling.delegation],
        deposit(STAKE, agent.address),
      );
      expect(receipt.status).toBe("reverted");
    });

    it("refuses a withdrawal under a deposit-only link", async () => {
      const held = await shares();
      const withdrawal = {
        value: 0n,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "redeem",
          args: [wallet.address, term, curveId, held, 0n],
        }),
      };
      expect(
        await refusal(agent, [link, ceiling.delegation], withdrawal),
      ).toContain("AllowedMethodsEnforcer:method-not-allowed");
      const receipt = await redeem(
        agent,
        [link, ceiling.delegation],
        withdrawal,
      );
      expect(receipt.status).toBe("reverted");
      expect(await shares()).toBe(held);
    });

    it("refuses a deposit above the link's cap", async () => {
      // 0.3 spent of 1: 0.8 more would pass the link's cap, not the ceiling's
      expect(
        await refusal(
          agent,
          [link, ceiling.delegation],
          deposit(parseEther("0.8")),
        ),
      ).toContain("NativeTokenTransferAmountEnforcer:allowance-exceeded");
      const receipt = await redeem(
        agent,
        [link, ceiling.delegation],
        deposit(parseEther("0.8")),
      );
      expect(receipt.status).toBe("reverted");
    });

    it("changes the limits: the wallet signs a new link and disables the old one", async () => {
      const wider = await signLink({
        cap: parseEther("2"),
        expiresAt: now + MONTH,
        canWithdraw: true,
      });
      const op = await buildDisableAgentLinksUserOp(client, {
        chainId: CHAIN,
        account,
        links: [link],
        withInitCode: false,
      });
      // the wallet signs; anyone submits, here the stranger
      const result = await runUserOp({
        chainId: CHAIN,
        op,
        sign: (unsigned) =>
          signAgentAccountUserOp(walletClient, unsigned, CHAIN),
        submitter: keySubmitter(stranger, intuitionTestnet, transport()),
      });
      expect(result).toMatchObject({ ok: true });
      expect((await readPermissionState(client, link)).isDisabled).toBe(true);

      const old = await redeem(
        agent,
        [link, ceiling.delegation],
        deposit(STAKE),
      );
      expect(old.status).toBe("reverted");

      // the new link allows the withdrawal the old one refused
      const held = await shares();
      const receipt = await redeem(agent, [wider, ceiling.delegation], {
        value: 0n,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "redeem",
          args: [wallet.address, term, curveId, held, 0n],
        }),
      });
      expect(receipt.status).toBe("success");
      expect(await shares()).toBe(0n);
      link = wider;
    });

    it("stops everything when the wallet disables the ceiling", async () => {
      const receipt = await send(
        wallet,
        buildDisableCeilingCall(ceiling.delegation, wallet.address),
      );
      expect(receipt.status).toBe("success");
      expect(
        (await readPermissionState(client, ceiling.delegation)).isDisabled,
      ).toBe(true);
      const after = await redeem(
        agent,
        [link, ceiling.delegation],
        deposit(STAKE),
      );
      expect(after.status).toBe("reverted");
    });
  },
);
