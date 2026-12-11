// @vitest-environment node
/**
 * Fork test: the browser key (ADR 0028) on an anvil fork of Intuition testnet
 * 13579, against the real HybridDeleGator. The wallet registers a WebCrypto
 * P-256 key on its voting account; the key's signatures on a delegation pass
 * the account's ERC-1271 check, its user operation revokes the delegation; the
 * wallet removes the key and its signatures stop passing.
 *
 *   anvil --odyssey --fork-url https://testnet.rpc.intuition.systems/http --gas-limit 30000000 --port 8548
 *   (--odyssey gives the fork the chain's P-256 precompile, which the browser key's checks need)
 *   FORK_RPC_URL=http://127.0.0.1:8548 bunx vitest run browser-key.fork
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  hashTypedData,
  http,
  parseAbi,
  parseEther,
  type PublicClient,
} from "viem";
import type { UserOperation } from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import {
  accountOpOutcome,
  accountUserOpHash,
  buildHandleOpsCall,
  signAccountUserOp,
} from "./account-operation";
import {
  buildAddKeyUserOp,
  buildRemoveKeyUserOp,
  createBrowserKey,
  hybridKeyAbi,
  isKeyRegistered,
  signAccountUserOpWithKey,
  signDelegationWithKey,
  type BrowserKey,
} from "./browser-key";
import { buildDelegation } from "./delegations";
import { loadQuestVoteEnforcer } from "./deployments";
import { FRAMEWORK } from "./framework";
import { buildRevocationUserOp } from "./revocation";
import { delegationTypedData } from "./signing";
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  type VotingAccount,
  type WalletCall,
} from "./voting-account";

const RPC = process.env.FORK_RPC_URL;
const MV = INTUITION_NETWORKS.testnet.multivault;
const CHAIN = intuitionTestnet.id;
const GAS = 3_000_000n;
const MAGIC = "0x1626ba7e";

describe.skipIf(!RPC)(
  "the browser key signs for the voting account, on a 13579 fork (ADR 0028)",
  { timeout: 600_000 },
  () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const delegate = privateKeyToAccount(generatePrivateKey()).address;
    let client: PublicClient;
    let wallet: ReturnType<
      typeof createWalletClient<
        ReturnType<typeof http>,
        typeof intuitionTestnet,
        typeof owner
      >
    >;
    let account: VotingAccount;
    let key: BrowserKey;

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
    /** Sends a signed user operation with the wallet's handleOps; the operation's own outcome. */
    const runOp = async (userOperation: UserOperation<"0.7">) => {
      const receipt = await send(
        buildHandleOpsCall({ userOperation, beneficiary: owner.address }),
      );
      return accountOpOutcome(
        receipt.logs,
        accountUserOpHash(CHAIN, userOperation),
      );
    };
    const config = () => {
      const d = loadQuestVoteEnforcer(CHAIN, MV);
      if (d.kind !== "deployed")
        throw new Error("QuestVoteEnforcer is not deployed on 13579");
      return d.config;
    };
    const delegation = () =>
      buildDelegation({
        config: config(),
        ownerVotingAccount: account.address,
        ownerWallet: owner.address,
        delegateWallet: delegate,
        domainId: config().collectionId,
        capPerQuest: parseEther("0.01"),
      });
    const accepts = async (
      signed: { signature: `0x${string}` },
      d: ReturnType<typeof delegation>,
    ) =>
      (await client.readContract({
        address: account.address,
        abi: hybridKeyAbi,
        functionName: "isValidSignature",
        args: [hashTypedData(delegationTypedData(d, CHAIN)), signed.signature],
      })) === MAGIC;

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
      await createTestClient({
        chain: intuitionTestnet,
        transport,
        mode: "anvil",
      }).setBalance({ address: owner.address, value: parseEther("100") });
      account = await deriveVotingAccount(CHAIN, owner.address);
      await send(buildDeployCall(account));
      await send(buildApproveCall(MV, account.address));
      await send(buildFundCall(account.address, parseEther("1")));
      key = await createBrowserKey();
    }, 600_000);

    it("registers the key by the wallet’s own user operation", async () => {
      expect(await isKeyRegistered(client, account.address, key)).toBe(false);
      const op = await signAccountUserOp(wallet, {
        chainId: CHAIN,
        userOperation: await buildAddKeyUserOp(client, {
          chainId: CHAIN,
          votingAccount: account.address,
          key,
        }),
      });
      expect(await runOp(op)).toEqual({ ok: true });
      expect(await isKeyRegistered(client, account.address, key)).toBe(true);
    });

    it("signs delegations the account accepts, many times over (high s normalized)", async () => {
      for (let i = 0; i < 8; i++) {
        const d = delegation();
        expect(
          await accepts(await signDelegationWithKey(key, d, CHAIN), d),
        ).toBe(true);
      }
      const d = delegation();
      const gas = await client.estimateGas({
        to: account.address,
        data: encodeFunctionData({
          abi: hybridKeyAbi,
          functionName: "isValidSignature",
          args: [
            hashTypedData(delegationTypedData(d, CHAIN)),
            (await signDelegationWithKey(key, d, CHAIN)).signature,
          ],
        }),
      });
      console.info(`isValidSignature with the browser key: ${gas} gas`);
    });

    it("refuses a signature by another key, or for another delegation", async () => {
      const other = await createBrowserKey();
      const d = delegation();
      expect(
        await accepts(
          await signDelegationWithKey({ ...other, keyId: key.keyId }, d, CHAIN),
          d,
        ),
      ).toBe(false);
      expect(
        await accepts(await signDelegationWithKey(key, delegation(), CHAIN), d),
      ).toBe(false);
    });

    it("revokes a delegation by the key’s user operation: no wallet signature", async () => {
      const d = { ...delegation(), signature: "0x" as const };
      const signed = await signDelegationWithKey(key, d, CHAIN);
      const op = await signAccountUserOpWithKey(
        client,
        key,
        await buildRevocationUserOp(client, {
          chainId: CHAIN,
          votingAccount: account.address,
          delegations: [signed],
        }),
      );
      expect(await runOp(op)).toEqual({ ok: true });
      const disabled = await client.readContract({
        address: FRAMEWORK.delegationManager,
        abi: parseAbi([
          "function disabledDelegations(bytes32) view returns (bool)",
        ]),
        functionName: "disabledDelegations",
        args: [signed.hash],
      });
      expect(disabled).toBe(true);
    });

    it("stops accepting the key once the wallet removes it", async () => {
      const op = await signAccountUserOp(wallet, {
        chainId: CHAIN,
        userOperation: await buildRemoveKeyUserOp(client, {
          chainId: CHAIN,
          votingAccount: account.address,
          keyId: key.keyId,
        }),
      });
      expect(await runOp(op)).toEqual({ ok: true });
      expect(await isKeyRegistered(client, account.address, key)).toBe(false);
      const d = delegation();
      expect(await accepts(await signDelegationWithKey(key, d, CHAIN), d)).toBe(
        false,
      );
    });
  },
);
