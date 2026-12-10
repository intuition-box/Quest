// @vitest-environment node
/**
 * Fork test: the voting account is for delegations only (ADR 0012) on an anvil
 * fork of Intuition testnet 13579, against the real MultiVault and the
 * HybridDeleGator. The wallet deploys it, approves it for deposits only and
 * funds it; the account deposits in the wallet's name and cannot redeem its
 * shares; the wallet votes and withdraws directly; the budget comes back by
 * the account's own user operation.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --gas-limit 30000000 --port 8548
 *   FORK_RPC_URL=http://127.0.0.1:8548 bunx vitest run voting-account.fork
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  http,
  parseEther,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import {
  accountOpOutcome,
  accountUserOpHash,
  buildHandleOpsCall,
  signAccountUserOp,
} from "./account-operation";
import { preflightCall } from "./vote";
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
  readVotingAccountState,
  setupStep,
  type VotingAccount,
  type WalletCall,
} from "./voting-account";

const RPC = process.env.FORK_RPC_URL;
const MV = INTUITION_NETWORKS.testnet.multivault;
const CHAIN = intuitionTestnet.id;
/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

describe.skipIf(!RPC)(
  "voting account for delegations only, on a 13579 fork (ADR 0012)",
  { timeout: 600_000 },
  () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    let client: PublicClient;
    let anvil: ReturnType<typeof createTestClient>;
    let wallet: ReturnType<
      typeof createWalletClient<
        ReturnType<typeof http>,
        typeof intuitionTestnet,
        typeof owner
      >
    >;
    let account: VotingAccount;
    let curveId: bigint;
    let forTerm: Hex;
    let againstTerm: Hex;

    const send = async (call: WalletCall & { gas?: bigint }) => {
      const hash = await wallet.sendTransaction({
        to: call.to,
        data: call.data,
        value: call.value,
        gas: call.gas ?? GAS,
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      expect(receipt.status).toBe("success");
      return receipt;
    };
    const shares = (who: Address, term: Hex) =>
      client.readContract({
        address: MV,
        abi: multivaultV2Abi,
        functionName: "getShares",
        args: [who, term, curveId],
      });
    const depositFor = (
      receiver: Address,
      term: Hex,
      assets: bigint,
    ): WalletCall & { data: Hex } => ({
      to: MV,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "deposit",
        args: [receiver, term, curveId, 0n],
      }),
      value: assets,
    });
    const redeemFor = (
      receiver: Address,
      term: Hex,
      amount: bigint,
    ): WalletCall & { data: Hex } => ({
      to: MV,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "redeem",
        args: [receiver, term, curveId, amount, 0n],
      }),
      value: 0n,
    });
    /** A call sent from the voting account itself, as a redeemed delegation makes it (anvil impersonation). */
    const fromAccount = async (call: WalletCall & { data: Hex }) => {
      await anvil.impersonateAccount({ address: account.address });
      const hash = await client.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: account.address,
            to: call.to,
            data: call.data,
            value: `0x${call.value.toString(16)}`,
            gas: `0x${GAS.toString(16)}`,
          },
        ],
      } as never); // anvil's eth_sendTransaction for an impersonated sender
      await anvil.stopImpersonatingAccount({ address: account.address });
      return client.waitForTransactionReceipt({ hash: hash as Hex }); // eth_sendTransaction returns the hash
    };

    beforeAll(async () => {
      const transport = http(RPC);
      client = createPublicClient({
        chain: intuitionTestnet,
        transport,
        pollingInterval: 500,
      });
      wallet = createWalletClient({
        chain: intuitionTestnet,
        transport,
        account: owner,
      });
      anvil = createTestClient({
        chain: intuitionTestnet,
        transport,
        mode: "anvil",
      });
      await anvil.setBalance({
        address: owner.address,
        value: parseEther("100"),
      });

      curveId = (
        await client.readContract({
          address: MV,
          abi: multivaultV2Abi,
          functionName: "getBondingCurveConfig",
        })
      ).defaultCurveId;

      // Two entries of one quest, created on the fork only, so the test never
      // depends on which quests the testnet holds.
      const [atomCost, tripleCost] = await Promise.all([
        client.readContract({
          address: MV,
          abi: multivaultV2Abi,
          functionName: "getAtomCost",
        }),
        client.readContract({
          address: MV,
          abi: multivaultV2Abi,
          functionName: "getTripleCost",
        }),
      ]);
      const tag = owner.address.slice(2, 10);
      const datas = ["entry-a", "entry-b", "best of", "quest"].map((s) =>
        stringToHex(`fork-test ${tag} ${s}`),
      );
      await send({
        to: MV,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "createAtoms",
          args: [datas, datas.map(() => atomCost)],
        }),
        value: atomCost * 4n,
      });
      const [a, b, p, q] = await Promise.all(
        datas.map((d) =>
          client.readContract({
            address: MV,
            abi: multivaultV2Abi,
            functionName: "calculateAtomId",
            args: [d],
          }),
        ),
      );
      await send({
        to: MV,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "createTriples",
          args: [
            [a, b],
            [p, p],
            [q, q],
            [tripleCost, tripleCost],
          ],
        }),
        value: tripleCost * 2n,
      });
      forTerm = await client.readContract({
        address: MV,
        abi: multivaultV2Abi,
        functionName: "calculateTripleId",
        args: [a, p, q],
      });
      const otherFor = await client.readContract({
        address: MV,
        abi: multivaultV2Abi,
        functionName: "calculateTripleId",
        args: [b, p, q],
      });
      againstTerm = await client.readContract({
        address: MV,
        abi: multivaultV2Abi,
        functionName: "getCounterIdFromTripleId",
        args: [otherFor],
      });
    }, 600_000);

    it("deploys, approves for deposits only and funds the delegation budget, from the wallet", async () => {
      account = await deriveVotingAccount(CHAIN, owner.address);
      const read = () =>
        readVotingAccountState(client, {
          wallet: owner.address,
          votingAccount: account.address,
          multivault: MV,
          fromBlock: 0n,
        });
      expect(setupStep(await read())).toBe("deploy");
      await send(buildDeployCall(account));
      expect(setupStep(await read())).toBe("approve");
      await send(buildApproveCall(MV, account.address));
      expect(setupStep(await read())).toBe("fund");
      await send(buildFundCall(account.address, parseEther("1")));
      expect(await read()).toEqual({
        deployed: true,
        balance: parseEther("1"),
        approval: "deposit",
      });
      expect(setupStep(await read())).toBe("ready");
      // a top-up is the same plain transfer
      await send(buildFundCall(account.address, parseEther("0.5")));
      expect((await read()).balance).toBe(parseEther("1.5"));
    });

    it("approved for DEPOSIT, the account deposits in the wallet’s name and its TRUST pays", async () => {
      const receipt = await fromAccount(
        depositFor(owner.address, forTerm, parseEther("0.2")),
      );
      expect(receipt.status).toBe("success");
      expect(await shares(owner.address, forTerm)).toBeGreaterThan(0n);
      expect(await shares(account.address, forTerm)).toBe(0n);
    });

    it("cannot redeem the wallet’s shares: MultiVault_RedeemerNotApproved, its cause in words", async () => {
      const held = await shares(owner.address, forTerm);
      expect(
        await preflightCall(
          client,
          account.address,
          redeemFor(owner.address, forTerm, held),
        ),
      ).toEqual({
        ok: false,
        reason: "MultiVault_RedeemerNotApproved",
        message:
          "The voting account only deposits for its wallet: the wallet withdraws its own positions.",
      });
    });

    it("the wallet votes and withdraws directly, as before the voting account", async () => {
      await send(depositFor(owner.address, againstTerm, parseEther("0.1")));
      expect(await shares(owner.address, againstTerm)).toBeGreaterThan(0n);
      const held = await shares(owner.address, forTerm);
      await send(redeemFor(owner.address, forTerm, held));
      expect(await shares(owner.address, forTerm)).toBe(0n);
    });

    it("withdraws the budget to the wallet by the account’s own user operation, signed and sent by the wallet", async () => {
      const amount = parseEther("0.7");
      const accountBefore = await client.getBalance({
        address: account.address,
      });
      const walletBefore = await client.getBalance({ address: owner.address });
      const op = await buildWithdrawBudgetUserOp(client, {
        chainId: CHAIN,
        votingAccount: account.address,
        wallet: owner.address,
        amount,
      });
      const signed = await signAccountUserOp(wallet, {
        chainId: CHAIN,
        userOperation: op,
      });
      const receipt = await send(
        buildHandleOpsCall({
          userOperation: signed,
          beneficiary: owner.address,
        }),
      );
      expect(
        accountOpOutcome(receipt.logs, accountUserOpHash(CHAIN, signed)),
      ).toEqual({ ok: true });
      expect(await client.getBalance({ address: account.address })).toBe(
        accountBefore - amount,
      );
      const gas = receipt.gasUsed * receipt.effectiveGasPrice;
      expect(await client.getBalance({ address: owner.address })).toBe(
        walletBefore + amount - gas,
      );
    });

    it("refuses a deposit once the wallet withdraws its approval", async () => {
      // approve(votingAccount, NONE): the wallet takes the approval back
      await send({
        to: MV,
        value: 0n,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "approve",
          args: [account.address, 0],
        }),
      });
      const state = await readVotingAccountState(client, {
        wallet: owner.address,
        votingAccount: account.address,
        multivault: MV,
        fromBlock: 0n,
      });
      expect(setupStep(state)).toBe("approve");
      const result = await preflightCall(
        client,
        account.address,
        depositFor(owner.address, forTerm, parseEther("0.05")),
      );
      expect(result).toMatchObject({
        ok: false,
        reason: "MultiVault_SenderNotApproved",
      });
    });
  },
);
