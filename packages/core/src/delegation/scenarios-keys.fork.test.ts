import { ANY_BENEFICIARY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
/**
 * Fork scenarios D (revocations and keys) and E (forgeries and reading) of
 * spec/plan/delegation-manager-scenarios.md, run against the step 4 services
 * on an anvil fork of Intuition testnet 13579: the deployed `QuestVoteEnforcer`
 * (`deployments/13579.json`), the real MultiVault, DelegationManager,
 * EntryPoint, HybridDeleGator and MultiSigDeleGator. ADRs 0036-0039, 0051,
 * 0054, 0055 and 0057 for D; ADRs 0041, 0044 and 0047 for E.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8575
 *   FORK_RPC_URL=http://127.0.0.1:8575 bunx vitest run scenarios-keys.fork
 *
 * FORK_GAS_REPORT=<path> writes the gas each landed user operation used as JSON.
 *
 * Every call is built by the app's services. A forgery builds what the
 * services refuse to build, and says so where it does. The indexer of E3 is
 * faked at the network boundary (`src/test/manager-world.ts`), fed payloads signed
 * on the fork and checked against the fork's state.
 *
 * The fork's clock is set to a fixed time inside the E2E and Y quests'
 * delegation windows, so the suite does not depend on the day it runs.
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import { writeFileSync } from "node:fs";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  http,
  isAddressEqual,
  parseEther,
  stringToHex,
  toFunctionSelector,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import { matchDelegatedCasts } from "../quests/resolution";
import { readDelegationEvents } from "../quests/resolution-reads";
import type { GraphqlRequest, ScheduleCandidate } from "../quests/schedule";
import * as world from "../test/manager-world";
import {
  buildAddSignerUserOp,
  buildSetupCall,
  createAndKeepManagerKey,
  planSetup,
  readSetupState,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupContext,
  type SetupOptions,
} from "./account-setup";
import { activeManager } from "./active-manager";
import { verifyManagerChain } from "./chain-verification";
import { planDelegateVote, type CarriedChain } from "./delegate-vote";
import { readRedemptions, signalCast } from "./delegated-votes";
import {
  buildDeployManagerCall,
  deriveDelegationManager,
  removeSignerCallData,
  type DelegationManager,
} from "./delegation-manager";
import {
  readDelegationWindow,
  type DelegationWindow,
} from "./delegation-window";
import { buildDelegation, buildRelay } from "./delegations";
import { loadQuestVoteEnforcer } from "./deployments";
import { planFollow, runFollow } from "./follow";
import { FRAMEWORK } from "./framework";
import { deriveManagers } from "./manager-attribution";
import {
  createManagerKey,
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "./manager-key";
import {
  deleteManagerKey,
  loadManagerKey,
  type KeyStorage,
} from "./manager-key-store";
import {
  buildManagerLink,
  delegateLinkOf,
  signManagerLink,
  type DelegateLink,
} from "./manager-link";
import {
  detectRecovery,
  listManagerKeys,
  planResign,
  prepareNewKey,
  recoverKey,
  runResign,
} from "./manager-recovery";
import { planOwnVote } from "./own-vote";
import {
  checkManagerPublication,
  decodeManagerPublication,
  encodePublication,
  signsForDelegator,
  type ManagerPublication,
} from "./publication";
import {
  checkPublicationThroughManager,
  findCarriedThroughManager,
  type PublishedContext,
} from "./published-delegations";
import {
  decodeEnforcerTerms,
  encodeLinkedTerms,
  readEntryWitness,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { redeemThroughManager, simulateRedemption } from "./redemption";
import { isDisabled, revokeDelegation, revokeManagerLink } from "./revocation";
import { signDelegation, type SignedDelegation } from "./signing";
import {
  buildUserOp,
  keySubmitter,
  runUserOp,
  signUserOpWithKey,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";
import { buildVotesCall, preflightCall, type RedeemCall } from "./vote";
import type { WalletCall } from "./voting-account";

const RPC = process.env.FORK_RPC_URL;
const GAS_REPORT = process.env.FORK_GAS_REPORT;
const CHAIN = intuitionTestnet.id;
/** Explicit gas for the wallets' own transactions: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

/** The setup's amounts, typed by the user in the app (spec "Setup"); any positive values do here. */
const AMOUNTS = { budget: parseEther("5"), float: parseEther("1") };
/** Both popup savers, confirmed on the fork (ADR 0056): the shortest setup. */
const SETUP: SetupOptions = { floatFirst: true, deployByInitCode: true };
const LINK_CAP = parseEther("2");
const DELEGATION_CAP = parseEther("1");
const VOTE = parseEther("0.2");
const SLIPPAGE_BPS = 100n;

/**
 * Quests of the collection and their entry A's `(entry, best of, quest)` term
 * id, from 13579's indexer on 2026-12-08; the schedule atoms are held by the
 * enforcer's admin 0x0478…0F74. Both open to delegates from 2026-12-05 00:00
 * to 2026-12-10 23:59:59 UTC.
 */
const QUESTS = {
  E2E: {
    id: "0x5a3b92868c5fe6b2fb5153022ed0977cd59b80a905158042864806cccb512322",
    entryA:
      "0x36098f5a2fc0e42d353e1ee5dedd3d39c34a2be4caba131ab6808e8742a3ce3b",
  },
  Y: {
    id: "0xa8254390aa3dd7e68fd38a5e192872f6a490ed6c8adcdaf87444663da851e6d3",
    entryA:
      "0xb7f115a6884907d080f56d100541debec1577846dbddd6fa61c69cf8172395e9",
  },
} as const satisfies Record<string, Quest>;
type Quest = { id: Hex; entryA: Hex };
const SCHEDULE_ADMIN: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const STARTS_ON = "1796169600";
const ENDS_ON = "1797033599";
/** 2026-12-06 23:33 UTC: inside both quests' delegation windows; the fork's clock is set here (`evm_setTime`). */
const IN_WINDOW = 1796600000;

type Wallet = ReturnType<
  typeof createWalletClient<
    ReturnType<typeof http>,
    typeof intuitionTestnet,
    PrivateKeyAccount
  >
>;

/** A user once set up: its wallet, browser key, DM and signed manager link. */
type Party = {
  name: string;
  address: Address;
  wallet: Wallet;
  votingAccount: Address;
  key: ManagerKey;
  manager: DelegationManager;
  link: SignedDelegation;
};

/** What one user operation used against the limits it was sent with. */
type GasLine = {
  op: string;
  txGasUsed: bigint;
  verificationUsed: bigint;
  verificationLimit: bigint;
  callUsed: bigint;
  callLimit: bigint;
};

/** One frame of a `callTracer` trace. */
type Frame = {
  from: string;
  to?: string;
  input: string;
  gasUsed: string;
  calls?: Frame[];
};
const frameSchema: z.ZodType<Frame> = z.lazy(() =>
  z.object({
    from: z.string(),
    to: z.string().optional(),
    input: z.string(),
    gasUsed: z.string(),
    calls: z.array(frameSchema).optional(),
  }),
);
const traceResponse = z.object({ result: frameSchema });
const CREATE_SENDER = toFunctionSelector(
  "function createSender(bytes initCode)",
);
const VALIDATE_USER_OP = toFunctionSelector(
  "function validateUserOp((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) userOp, bytes32 userOpHash, uint256 missingAccountFunds)",
);
const flatten = (frame: Frame): Frame[] => [
  frame,
  ...(frame.calls ?? []).flatMap(flatten),
];

describe.skipIf(!RPC)(
  "delegation manager scenarios D and E on a 13579 fork",
  { timeout: 1_800_000 },
  () => {
    let client: PublicClient;
    let anvil: ReturnType<typeof createTestClient>;
    let config: QuestVoteEnforcerConfig;
    let deployBlock: bigint;
    let startBlock: bigint;
    let window: DelegationWindow & { kind: "scheduled" };
    let curveId: bigint;
    const transport = () => http(RPC);

    /** The published manager links, by wallet: what the indexer would answer `activeManager`. */
    const published = new Map<string, SignedDelegation[]>();
    const links = {
      managerLinksOf: async (wallet: Address) =>
        published.get(wallet.toLowerCase()) ?? [],
    };
    const publish = (wallet: Address, link: SignedDelegation) =>
      published.set(wallet.toLowerCase(), [
        ...(published.get(wallet.toLowerCase()) ?? []),
        link,
      ]);

    const stored = new Map<string, string>();
    const keys: KeyStorage = {
      get: async (id) => stored.get(id) ?? null,
      set: async (id, value) => void stored.set(id, value),
      delete: async (id) => void stored.delete(id),
    };

    const gasLines: GasLine[] = [];

    const freshWallet = async (): Promise<Wallet> => {
      const account = privateKeyToAccount(generatePrivateKey());
      await anvil.setBalance({
        address: account.address,
        value: parseEther("100"),
      });
      return createWalletClient({
        chain: intuitionTestnet,
        transport: transport(),
        account,
      });
    };

    const send = async (
      wallet: Wallet,
      call: WalletCall,
    ): Promise<TransactionReceipt> => {
      const hash = await wallet.sendTransaction({
        to: call.to,
        data: call.data,
        value: call.value,
        gas: GAS,
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      expect(receipt.status).toBe("success");
      return receipt;
    };

    /** The wallet as `handleOps` sender. */
    const walletSubmitter = (wallet: Wallet): Submitter => ({
      address: wallet.account.address,
      async send({ to, data, value, gas }) {
        const hash = await wallet.sendTransaction({ to, data, value, gas });
        return {
          hash,
          receipt: await client.waitForTransactionReceipt({ hash }),
        };
      },
    });
    const keyOf = (key: ManagerKey): Submitter =>
      keySubmitter(keyAccount(key), intuitionTestnet, transport());

    const shares = (who: Address, term: Hex) =>
      client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getShares",
        args: [who, term, curveId],
      });
    const entryOf = async (termIds: Hex[]) => {
      const witness = await readEntryWitness(client, {
        multivault: config.multivault,
        termIds,
      });
      if (witness.kind !== "ok")
        throw new Error(`No entry witness: ${witness.kind}`);
      return witness.entryOf;
    };
    const now = async () => (await client.getBlock()).timestamp;

    /** What the user operation of `hash` used, from a `callTracer` trace, checked against its limits. */
    const recordGas = async (op: string, hash: Hex): Promise<GasLine> => {
      const [tx, receipt] = await Promise.all([
        client.getTransaction({ hash }),
        client.getTransactionReceipt({ hash }),
      ]);
      const decoded = decodeFunctionData({
        abi: entryPoint07Abi,
        data: tx.input,
      });
      if (decoded.functionName !== "handleOps")
        throw new Error(`Not a handleOps transaction: ${hash}`);
      const [[userOp]] = decoded.args;
      const response = await fetch(RPC ?? "", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "debug_traceTransaction",
          params: [hash, { tracer: "callTracer" }],
        }),
      });
      const frames = flatten(traceResponse.parse(await response.json()).result);
      const used = (match: (f: Frame) => boolean) =>
        frames.filter(match).reduce((sum, f) => sum + BigInt(f.gasUsed), 0n);
      const toSender = (f: Frame) =>
        !!f.to && isAddressEqual(f.to as Address, userOp.sender); // callTracer addresses are hex
      const fromEntryPoint = (f: Frame) =>
        isAddressEqual(f.from as Address, FRAMEWORK.entryPoint); // callTracer addresses are hex
      const word = BigInt(userOp.accountGasLimits);
      const line: GasLine = {
        op,
        txGasUsed: receipt.gasUsed,
        verificationUsed:
          used((f) => f.input.startsWith(CREATE_SENDER)) +
          used((f) => toSender(f) && f.input.startsWith(VALIDATE_USER_OP)),
        verificationLimit: word >> 128n,
        callUsed: used(
          (f) =>
            fromEntryPoint(f) &&
            toSender(f) &&
            f.input.toLowerCase() === userOp.callData.toLowerCase(),
        ),
        callLimit: word & ((1n << 128n) - 1n),
      };
      expect(line.verificationUsed).toBeLessThanOrEqual(line.verificationLimit);
      expect(line.callUsed).toBeLessThanOrEqual(line.callLimit);
      gasLines.push(line);
      return line;
    };

    const setupContext = (): SetupContext => ({
      config,
      client,
      keys,
      links,
      fromBlock: deployBlock,
    });

    /** Runs `planSetup`'s steps as the app does, for `wallet` (a fresh one by default). */
    const setUp = async (name: string, given?: Wallet): Promise<Party> => {
      const wallet = given ?? (await freshWallet());
      const address = wallet.account.address;
      const plan = planSetup(
        await readSetupState(setupContext(), address),
        SETUP,
      );
      if (plan.kind !== "steps")
        throw new Error(`Setup of ${name} blocked: ${plan.reason}`);
      let signedOp: PackedUserOp | null = null;
      for (const step of plan.steps) {
        const state = await readSetupState(setupContext(), address);
        switch (step.id) {
          case "create-key":
            await createAndKeepManagerKey(CHAIN, address, keys);
            break;
          case "sign-add-signer": {
            if (!state.key) throw new Error("No key to add");
            const op = await buildAddSignerUserOp(client, {
              chainId: CHAIN,
              manager: state.manager,
              key: state.key,
              withInitCode: step.withInitCode,
            });
            signedOp = await signAddSignerUserOp(wallet, op, CHAIN);
            break;
          }
          case "submit-add-signer": {
            const key = await loadManagerKey(CHAIN, address, keys);
            if (!key || !signedOp) throw new Error("Nothing signed to submit");
            const result = await submitAddSigner({
              chainId: CHAIN,
              op: signedOp,
              submitter:
                step.signer === "key" ? keyOf(key) : walletSubmitter(wallet),
            });
            expect(result).toMatchObject({ ok: true });
            break;
          }
          case "sign-manager-link": {
            const link = await buildManagerLink({
              config,
              wallet: address,
              capPerQuest: LINK_CAP,
              manager: state.manager,
            });
            publish(address, await signManagerLink(wallet, link, CHAIN));
            break;
          }
          case "forward-budget":
            throw new Error("ADR 0065’s savers are off in this suite");
          default:
            await send(
              wallet,
              await buildSetupCall(config, state, step.id, AMOUNTS),
            );
        }
      }
      const after = await readSetupState(setupContext(), address);
      const rest = planSetup(after, SETUP);
      const key = await loadManagerKey(CHAIN, address, keys);
      const [link] = published.get(address.toLowerCase()) ?? [];
      if (rest.kind !== "steps" || rest.steps.length > 0 || !key || !link)
        throw new Error(`Setup of ${name} did not complete`);
      return {
        name,
        address,
        wallet,
        votingAccount: after.votingAccount,
        key,
        manager: after.manager,
        link,
      };
    };

    const linkOf = async (
      party: Pick<Party, "address" | "link">,
    ): Promise<DelegateLink> => {
      const result = await delegateLinkOf(config, party.address, party.link);
      if (!result.ok) throw new Error(`Not a manager link: ${result.reason}`);
      return result.delegateLink;
    };

    /** `from`'s DM delegates its voice on the collection to `to`'s active DM and link, signed by `from`'s key. */
    const delegate = async (
      from: Party,
      to: Party,
    ): Promise<SignedDelegation> =>
      signDelegationWithKey(
        from.key,
        buildDelegation({
          config,
          managerLink: from.link,
          delegateManager: to.manager.address,
          delegateLink: await linkOf(to),
          domainId: config.collectionId,
          capPerQuest: DELEGATION_CAP,
        }),
        CHAIN,
      );

    /** `carrier`'s DM relays `parent` to `next`'s DM, signed by the carrier's key. */
    const relay = async (
      carrier: Party,
      parent: SignedDelegation,
      next: Party,
    ): Promise<SignedDelegation> =>
      signDelegationWithKey(
        carrier.key,
        buildRelay({
          config,
          parent,
          carrierManager: carrier.manager.address,
          nextManager: next.manager.address,
          delegateLink: await linkOf(next),
        }),
        CHAIN,
      );

    /** The delegate's vote for the voices it carries, as `planDelegateVote` builds it. */
    const planCarried = async (
      delegateWallet: Address,
      quest: Quest,
      carried: CarriedChain[],
    ) =>
      planDelegateVote(client, {
        config,
        wallet: delegateWallet,
        slippageBps: SLIPPAGE_BPS,
        deposits: [{ termId: quest.entryA, assets: VOTE }],
        questId: quest.id,
        entryOf: await entryOf([quest.entryA]),
        window,
        now: await now(),
        carried,
      });

    /** The delegate (its key, its DM as the chain's leaf) votes `owner`'s voice: planned, landed, credited to the owner. */
    const voteCarried = async (
      delegateWallet: Address,
      key: ManagerKey,
      quest: Quest,
      chain: SignedDelegation[],
      owner: Address,
      label: string,
    ) => {
      const before = await shares(owner, quest.entryA);
      const plan = await planCarried(delegateWallet, quest, [{ chain, owner }]);
      expect(plan.notCast).toEqual([]);
      if (!plan.call) throw new Error("No call planned");
      const result = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: plan.call,
        key: keyAccount(key),
        submitter: keyOf(key),
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.hash) throw new Error("No transaction sent");
      await recordGas(label, result.hash);
      expect(await shares(owner, quest.entryA)).toBeGreaterThan(before);
      expect(await shares(delegateWallet, quest.entryA)).toBe(0n);
      return result.hash;
    };

    /** The redemption the app would send for `chain` if its plan let it: to read the chain's own refusal. */
    const forcedCall = async (
      owner: Address,
      chain: Delegation[],
      quest: Quest,
    ): Promise<RedeemCall> =>
      buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain,
            wallet: owner,
            deposits: [{ termId: quest.entryA, assets: VOTE, minShares: 0n }],
          },
        ],
        quest: {
          config,
          questId: quest.id,
          entryOf: await entryOf([quest.entryA]),
          startsOn: window.startsOn,
          endsOn: window.endsOn,
        },
      });

    /** `key` has its DM (the chain's leaf delegate) try `chain`: the decoded refusal of the simulation, nothing sent. */
    const tryCarried = async (
      key: ManagerKey,
      owner: Address,
      chain: Delegation[],
      quest: Quest,
    ) =>
      redeemThroughManager(client, {
        chainId: CHAIN,
        call: await forcedCall(owner, chain, quest),
        key: keyAccount(key),
        submitter: keyOf(key),
      });

    /** The owner's own vote through its manager link alone, redeemed by the DM it names (no window, ADR 0033). */
    const ownCall = async (
      owner: Address,
      link: Delegation,
      quest: Quest,
    ): Promise<RedeemCall> =>
      buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain: [link],
            wallet: owner,
            deposits: [{ termId: quest.entryA, assets: VOTE, minShares: 0n }],
          },
        ],
        quest: {
          config,
          questId: quest.id,
          entryOf: await entryOf([quest.entryA]),
        },
      });

    const verify = (chain: Delegation[], redeemer: Address) =>
      verifyManagerChain(client, chain, { redeemer, config });
    const followCtx = (managerLink: Delegation) => ({
      config,
      client,
      links,
      managerLink,
    });

    const castsOn = async (
      quest: Quest,
      members: Party[],
      candidates: Address[],
    ) => {
      const events = await readDelegationEvents(client, {
        multivault: config.multivault,
        enforcer: config.enforcer,
        delegationManager: FRAMEWORK.delegationManager,
        questId: quest.id,
        votingAccounts: members.map((m) => m.votingAccount),
        fromBlock: startBlock,
        toBlock: await client.getBlockNumber(),
      });
      return matchDelegatedCasts({
        delegationManager: FRAMEWORK.delegationManager,
        members: members.map((m) => ({
          address: m.address,
          votingAccount: m.votingAccount,
        })),
        managers: await deriveManagers(CHAIN, candidates),
        questTermIds: [quest.entryA],
        ...events,
      });
    };

    // shared between scenarios: D5 feeds E3, D7 feeds E4, E1 feeds E2 and E4
    let d5: {
      m: Party;
      s: Party;
      z: Party;
      old: SignedDelegation;
      resigned: SignedDelegation;
      relay: SignedDelegation;
      oldKey: ManagerKey;
      newKey: ManagerKey;
    };
    let d7: { m: Party; a: Party; v2: DelegationManager; voteHash: Hex };
    let e: { m: Party; s: Party; z: Party; mToS: SignedDelegation };

    beforeAll(async () => {
      // no block-number cache: a log scan's upper bound must include the block just mined
      client = createPublicClient({
        chain: intuitionTestnet,
        transport: transport(),
        cacheTime: 0,
      });
      anvil = createTestClient({
        mode: "anvil",
        chain: intuitionTestnet,
        transport: transport(),
      });
      // the delegation windows are fixed; the day the suite runs is not
      await client.request({
        method: "evm_setTime",
        params: [IN_WINDOW],
      } as never); // anvil's evm_setTime, not in viem's schema
      await anvil.mine({ blocks: 1 });
      const deployment = loadQuestVoteEnforcer(
        CHAIN,
        INTUITION_NETWORKS.testnet.multivault,
      );
      if (deployment.kind !== "deployed")
        throw new Error(`No QuestVoteEnforcer on 13579: ${deployment.kind}`);
      config = deployment.config;
      deployBlock = deployment.deployBlock;
      startBlock = await client.getBlockNumber();
      ({ defaultCurveId: curveId } = await client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getBondingCurveConfig",
      }));
      const candidate = (timestamp: string): ScheduleCandidate[] => [
        { timestamp, admin: SCHEDULE_ADMIN, seconds: Number(timestamp) },
      ];
      const read = await readDelegationWindow(client, {
        config,
        questId: QUESTS.E2E.id,
        candidates: {
          startsOn: candidate(STARTS_ON),
          endsOn: candidate(ENDS_ON),
        },
      });
      if (read.kind !== "scheduled")
        throw new Error("Quest E2E is not scheduled on 13579");
      window = read;
    });

    // ------------------------------------------------------------------ D. Revocations and keys

    it("D1: the middle relay of a depth-5 chain is revoked: below it refused, above it passes", async () => {
      const m = await setUp("Max");
      const d = [
        await setUp("D1"),
        await setUp("D2"),
        await setUp("D3"),
        await setUp("D4"),
        await setUp("D5"),
      ];
      const toD1 = await delegate(m, d[0]);
      const relays = [toD1];
      for (let i = 1; i < d.length; i++)
        relays.push(await relay(d[i - 1], relays[i - 1], d[i]));
      // leaf to root: the chain held by d[i]
      const chainOf = (i: number) => [
        ...relays.slice(0, i + 1).reverse(),
        m.link,
      ];
      const quest = QUESTS.E2E;

      // the middle relay, D2 → D3, revoked by D2's key
      const middle = relays[2];
      const revoked = await revokeDelegation(client, {
        chainId: CHAIN,
        manager: d[1].manager.address,
        delegation: middle,
        key: keyAccount(d[1].key),
        submitter: keyOf(d[1].key),
      });
      expect(revoked).toMatchObject({ ok: true });
      if (!("hash" in revoked)) throw new Error("No transaction sent");
      await recordGas("D1: D2 revokes its relay to D3", revoked.hash);

      const before = await shares(m.address, quest.entryA);
      for (const i of [2, 3, 4]) {
        const plan = await planCarried(d[i].address, quest, [
          { chain: chainOf(i), owner: m.address },
        ]);
        expect(plan.notCast.map((n) => n.reason)).toEqual(["revoked"]);
        expect(await verify(chainOf(i), d[i].manager.address)).toMatchObject({
          ok: false,
          fault: { kind: "disabled", index: i - 2 },
        });
        expect(
          await tryCarried(d[i].key, m.address, chainOf(i), quest),
        ).toMatchObject({
          ok: false,
          reason: "CannotUseADisabledDelegation",
          hash: null,
        });
      }
      expect(await shares(m.address, quest.entryA)).toBe(before);
      await voteCarried(
        d[1].address,
        d[1].key,
        quest,
        chainOf(1),
        m.address,
        "D1: D2 votes Max above the revoked relay (3 links)",
      );
    });

    it("D2: Max disables his manager link: every chain through it refused, his own vote by the DM refused, the wallet still votes", async () => {
      const [m, s] = [await setUp("Max"), await setUp("Saulo")];
      const mToS = await delegate(m, s);
      const quest = QUESTS.E2E;
      const unlinked = await revokeManagerLink(client, {
        chainId: CHAIN,
        link: m.link,
        wallet: m.wallet,
        submitter: keyOf(m.key),
      });
      expect(unlinked).toMatchObject({ ok: true });
      if (!("hash" in unlinked)) throw new Error("No transaction sent");
      await recordGas(
        "D2: Max disables his manager link (wallet-signed)",
        unlinked.hash,
      );
      expect(
        (await activeManager({ config, client, links }, m.address)).kind,
      ).toBe("default");

      const before = await shares(m.address, quest.entryA);
      const plan = await planCarried(s.address, quest, [
        { chain: [mToS, m.link], owner: m.address },
      ]);
      expect(plan.notCast.map((n) => n.reason)).toEqual(["revoked"]);
      expect(
        await tryCarried(s.key, m.address, [mToS, m.link], quest),
      ).toMatchObject({
        ok: false,
        reason: "CannotUseADisabledDelegation",
        hash: null,
      });

      const ownInput = {
        wallet: m.address,
        questId: quest.id,
        entryOf: await entryOf([quest.entryA]),
        slippageBps: SLIPPAGE_BPS,
        entries: [{ termId: quest.entryA, side: "for" as const, amount: VOTE }],
      };
      const own = await planOwnVote(
        { config, client, links, storage: keys },
        ownInput,
      );
      expect(own).toMatchObject({ kind: "wallet", reason: "link-disabled" });
      const forcedOwn = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: await ownCall(m.address, m.link, quest),
        key: keyAccount(m.key),
        submitter: keyOf(m.key),
      });
      expect(forcedOwn).toMatchObject({
        ok: false,
        reason: "CannotUseADisabledDelegation",
        hash: null,
      });
      expect(await shares(m.address, quest.entryA)).toBe(before);

      // the wallet fallback: the plan's lines deposited from the wallet, as the app's `depositBatch` hook sends them
      if (own.kind !== "wallet") throw new Error("Not a wallet plan");
      await send(m.wallet, {
        to: config.multivault,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "depositBatch",
          args: [
            m.address,
            own.deposits.map((x) => x.termId),
            own.deposits.map(() => own.curveId),
            own.deposits.map((x) => x.assets),
            own.deposits.map((x) => x.minShares),
          ],
        }),
        value: own.total,
      });
      expect(await shares(m.address, quest.entryA)).toBeGreaterThan(before);
    });

    it("D3: Saulo disables his manager link: every voice naming it stops with DelegateLinkDisabled (ADR 0039)", async () => {
      const [m, a, s, z] = [
        await setUp("Max"),
        await setUp("Ana"),
        await setUp("Saulo"),
        await setUp("Zet"),
      ];
      const mToS = await delegate(m, s);
      const aToS = await delegate(a, s);
      const sToZ = await relay(s, mToS, z);
      const sLink = await linkOf(s);
      const quest = QUESTS.E2E;

      const unlinked = await revokeManagerLink(client, {
        chainId: CHAIN,
        link: s.link,
        wallet: s.wallet,
        submitter: keyOf(s.key),
      });
      expect(unlinked).toMatchObject({ ok: true });
      if (!("hash" in unlinked)) throw new Error("No transaction sent");
      await recordGas("D3: Saulo disables his manager link", unlinked.hash);

      const voices = [
        { holder: s, owner: m, chain: [mToS, m.link] },
        { holder: s, owner: a, chain: [aToS, a.link] },
        { holder: z, owner: m, chain: [sToZ, mToS, m.link] },
      ];
      for (const { holder, owner, chain } of voices) {
        const before = await shares(owner.address, quest.entryA);
        const plan = await planCarried(holder.address, quest, [
          { chain, owner: owner.address },
        ]);
        expect(plan.notCast.map((n) => n.reason)).toEqual(["revoked"]);
        expect(await verify(chain, holder.manager.address)).toMatchObject({
          ok: false,
          fault: { kind: "delegate-link-disabled", delegateLink: sLink },
        });
        expect(
          await tryCarried(holder.key, owner.address, chain, quest),
        ).toMatchObject({
          ok: false,
          reason: `DelegateLinkDisabled(${sLink})`,
          hash: null,
        });
        expect(await shares(owner.address, quest.entryA)).toBe(before);
      }
    });

    it("D4: Max delegates to Saulo before Saulo sets up (delegate link zero); Saulo sets up and votes; the follow re-signs with his link", async () => {
      const m = await setUp("Max");
      const sWallet = await freshWallet();
      const sAddress = sWallet.account.address;
      const sManager = await deriveDelegationManager(CHAIN, sAddress, 1);
      // no manager link published for Saulo: the app signs delegateLink = 0 (ADR 0039)
      expect(
        (await activeManager({ config, client, links }, sAddress)).kind,
      ).toBe("default");
      const mToS = await signDelegationWithKey(
        m.key,
        buildDelegation({
          config,
          managerLink: m.link,
          delegateManager: sManager.address,
          delegateLink: null,
          domainId: config.collectionId,
          capPerQuest: DELEGATION_CAP,
        }),
        CHAIN,
      );
      expect(decodeEnforcerTerms(mToS.caveats[0].terms)).toMatchObject({
        kind: "linked",
        delegateLink: `0x${"00".repeat(32)}`,
      });

      const s = await setUp("Saulo", sWallet);
      expect(s.manager.address).toBe(sManager.address);
      await voteCarried(
        s.address,
        s.key,
        QUESTS.E2E,
        [mToS, m.link],
        m.address,
        "D4: Saulo votes Max (delegate link zero)",
      );

      const ctx = followCtx(m.link);
      const plan = await planFollow(ctx, [
        { delegation: mToS, delegateWallet: s.address },
      ]);
      expect(plan.map((p) => p.kind)).toEqual(["follow"]);
      const [outcome] = await runFollow(ctx, plan, {
        key: m.key,
        submitter: keyOf(m.key),
        enabled: true,
      });
      if (outcome.kind !== "followed")
        throw new Error(`Follow did not run: ${outcome.kind}`);
      await recordGas(
        "D4: Max’s follow revokes the zero-link delegation",
        outcome.revokeHash,
      );
      expect(await isDisabled(client, getDelegationHashOffchain(mToS))).toBe(
        true,
      );
      expect(outcome.signed.delegate).toBe(s.manager.address);
      expect(
        decodeEnforcerTerms(outcome.signed.caveats[0].terms),
      ).toMatchObject({ kind: "linked", delegateLink: await linkOf(s) });
      expect(
        (
          await planFollow(ctx, [
            { delegation: outcome.signed, delegateWallet: s.address },
          ])
        ).map((p) => p.kind),
      ).toEqual(["up-to-date"]);
      await voteCarried(
        s.address,
        s.key,
        QUESTS.Y,
        [outcome.signed, m.link],
        m.address,
        "D4: Saulo votes Max (followed, linked)",
      );
    });

    it("D5: a lost key: the relay below the re-signed delegation still votes (same hash, ADR 0054)", async () => {
      const [m, s, z] = [
        await setUp("Max"),
        await setUp("Saulo"),
        await setUp("Zet"),
      ];
      const mToS = await delegate(m, s);
      const sToZ = await relay(s, mToS, z);
      const quest = QUESTS.E2E;

      // the browser storage is cleared: the key is lost
      await deleteManagerKey(CHAIN, m.address, keys);
      const recoveryCtx = { config, client, keys, links };
      const state = await detectRecovery(recoveryCtx, m.address);
      if (state.kind !== "no-key")
        throw new Error(`Not a lost key: ${state.kind}`);
      const newKey = await prepareNewKey(CHAIN, m.address, keys);
      await send(m.wallet, { to: newKey.address, value: AMOUNTS.float });
      const recovered = await recoverKey({
        ctx: recoveryCtx,
        client,
        wallet: m.wallet,
        state,
        newKey,
        remove: [m.key.address],
        submitter: keyOf(newKey),
      });
      expect(recovered).toMatchObject({ ok: true });
      if (!recovered.ok) return;
      await recordGas("D5: Max replaces his lost key", recovered.hash);

      expect(
        await tryCarried(z.key, m.address, [sToZ, mToS, m.link], quest),
      ).toMatchObject({
        ok: false,
        reason: "InvalidERC1271Signature",
        hash: null,
      });
      const plan = await planResign(
        { config, client },
        { manager: m.manager.address, signed: [mToS] },
      );
      expect(plan.skipped).toEqual([]);
      const [resigned] = await runResign(newKey, CHAIN, plan);
      expect(getDelegationHashOffchain(resigned)).toBe(
        getDelegationHashOffchain(mToS),
      );
      expect(sToZ.authority).toBe(getDelegationHashOffchain(resigned));
      await voteCarried(
        z.address,
        z.key,
        quest,
        [sToZ, resigned, m.link],
        m.address,
        "D5: Zet votes Max through Saulo’s relay below the re-signed delegation",
      );
      d5 = {
        m: { ...m, key: newKey },
        s,
        z,
        old: mToS,
        resigned,
        relay: sToZ,
        oldKey: m.key,
        newKey,
      };
    });

    it("D6: a thief’s copied key signs Max → Pirate; Max recovers and ticks only Saulo: Pirate stays void, Saulo’s re-signed votes (ADR 0057)", async () => {
      const [m, s, p] = [
        await setUp("Max"),
        await setUp("Saulo"),
        await setUp("Pirate"),
      ];
      const mToS = await delegate(m, s);
      // the thief holds a copy of Max's key: it signs a delegation of Max's voice to itself
      const mToP = await delegate(m, p);
      const quest = QUESTS.E2E;

      // Max recovers from a device without the key (ADR 0055): the copied key is listed and picked for removal
      await deleteManagerKey(CHAIN, m.address, keys);
      const recoveryCtx = { config, client, keys, links };
      const state = await detectRecovery(recoveryCtx, m.address);
      if (state.kind !== "no-key")
        throw new Error(`Not recoverable: ${state.kind}`);
      const listed = await listManagerKeys(client, m.manager, {
        fromBlock: startBlock,
      });
      expect(listed.map((k) => k.address)).toEqual([m.key.address]);
      const newKey = await prepareNewKey(CHAIN, m.address, keys);
      await send(m.wallet, { to: newKey.address, value: AMOUNTS.float });
      const recovered = await recoverKey({
        ctx: recoveryCtx,
        client,
        wallet: m.wallet,
        state,
        newKey,
        remove: [m.key.address],
        submitter: keyOf(newKey),
      });
      expect(recovered).toMatchObject({ ok: true });
      if (!recovered.ok) return;
      await recordGas("D6: Max removes the copied key", recovered.hash);

      // both are void and listed; Max ticks only the delegation he recognizes
      const plan = await planResign(
        { config, client },
        { manager: m.manager.address, signed: [mToS, mToP] },
      );
      expect(plan.replacements.map((r) => r.old.hash)).toEqual([
        mToS.hash,
        mToP.hash,
      ]);
      const ticked = plan.replacements.filter((r) => r.old.hash === mToS.hash);
      const [resigned] = await runResign(newKey, CHAIN, {
        replacements: ticked,
      });

      const before = await shares(m.address, quest.entryA);
      expect(await verify([mToP, m.link], p.manager.address)).toMatchObject({
        ok: false,
        fault: { kind: "bad-signature", index: 0 },
      });
      expect(
        await tryCarried(p.key, m.address, [mToP, m.link], quest),
      ).toMatchObject({
        ok: false,
        reason: "InvalidERC1271Signature",
        hash: null,
      });
      expect(await shares(m.address, quest.entryA)).toBe(before);
      expect(await verify([resigned, m.link], s.manager.address)).toMatchObject(
        { ok: true, owner: m.address },
      );
      await voteCarried(
        s.address,
        s.key,
        quest,
        [resigned, m.link],
        m.address,
        "D6: Saulo votes Max (re-signed)",
      );
    });

    it("D7: the stolen key removes Max’s wallet; Max disables the link and moves to DM v2; the thief votes nothing, delegations follow to v2 and vote", async () => {
      const [m, a] = [await setUp("Max"), await setUp("Ana")];
      const aToM = await delegate(a, m);
      const mLink = await linkOf(m);
      const quest = QUESTS.E2E;
      const thief = m.key;

      // the thief's key takes the DM over: one operation removing the wallet from its signers
      const takeOver = await buildUserOp(client, {
        chainId: CHAIN,
        sender: m.manager.address,
        callData: removeSignerCallData(m.address),
        callGasLimit: 300_000n,
      });
      const taken = await runUserOp({
        chainId: CHAIN,
        op: takeOver,
        sign: (op) => signUserOpWithKey(client, keyAccount(thief), op),
        submitter: keyOf(thief),
      });
      expect(taken).toMatchObject({ ok: true });
      const recoveryCtx = { config, client, keys, links };
      expect(await detectRecovery(recoveryCtx, m.address)).toMatchObject({
        kind: "taken-over",
      });
      expect(
        planSetup(await readSetupState(setupContext(), m.address), SETUP),
      ).toEqual({ kind: "blocked", reason: "manager-taken-over" });

      // Max disables his manager link with his wallet (through his voting account, which the key cannot sign for)
      const unlinked = await revokeManagerLink(client, {
        chainId: CHAIN,
        link: m.link,
        wallet: m.wallet,
        submitter: walletSubmitter(m.wallet),
      });
      expect(unlinked).toMatchObject({ ok: true });
      const before = await shares(m.address, quest.entryA);
      const thiefOwn = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: await ownCall(m.address, m.link, quest),
        key: keyAccount(thief),
        submitter: keyOf(thief),
      });
      expect(thiefOwn).toMatchObject({
        ok: false,
        reason: "CannotUseADisabledDelegation",
        hash: null,
      });
      const aBefore = await shares(a.address, quest.entryA);
      expect(
        await tryCarried(thief, a.address, [aToM, a.link], quest),
      ).toMatchObject({
        ok: false,
        reason: `DelegateLinkDisabled(${mLink})`,
        hash: null,
      });
      expect(await shares(m.address, quest.entryA)).toBe(before);
      expect(await shares(a.address, quest.entryA)).toBe(aBefore);

      // DM v2: deployed by the wallet, a new key added, a new link signed and published (ADR 0036)
      const v2 = await deriveDelegationManager(CHAIN, m.address, 2);
      await send(m.wallet, buildDeployManagerCall(v2));
      const newKey = createManagerKey();
      await send(m.wallet, { to: newKey.address, value: AMOUNTS.float });
      const addSigner = await signAddSignerUserOp(
        m.wallet,
        await buildAddSignerUserOp(client, {
          chainId: CHAIN,
          manager: v2,
          key: newKey.address,
          withInitCode: false,
        }),
        CHAIN,
      );
      expect(
        await submitAddSigner({
          chainId: CHAIN,
          op: addSigner,
          submitter: keyOf(newKey),
        }),
      ).toMatchObject({ ok: true });
      const linkV2 = await signManagerLink(
        m.wallet,
        await buildManagerLink({
          config,
          wallet: m.address,
          capPerQuest: LINK_CAP,
          manager: v2,
        }),
        CHAIN,
      );
      publish(m.address, linkV2);
      const active = await activeManager({ config, client, links }, m.address);
      expect(active.kind === "linked" && active.manager.version).toBe(2);

      // Ana's follow: her delegation to v1 is revoked and re-signed to v2 and its link
      const ctx = followCtx(a.link);
      const plan = await planFollow(ctx, [
        { delegation: aToM, delegateWallet: m.address },
      ]);
      expect(plan.map((p) => p.kind)).toEqual(["follow"]);
      const [outcome] = await runFollow(ctx, plan, {
        key: a.key,
        submitter: keyOf(a.key),
        enabled: true,
      });
      if (outcome.kind !== "followed")
        throw new Error(`Follow did not run: ${outcome.kind}`);
      expect(outcome.signed.delegate).toBe(v2.address);
      expect(await isDisabled(client, getDelegationHashOffchain(aToM))).toBe(
        true,
      );

      const voteHash = await voteCarried(
        m.address,
        newKey,
        quest,
        [outcome.signed, a.link],
        a.address,
        "D7: Max v2 votes Ana (followed delegation)",
      );
      d7 = {
        m: { ...m, key: newKey, manager: v2, link: linkV2 },
        a,
        v2,
        voteHash,
      };
    });

    it("D8: two live manager links: activeManager ambiguous, the setup blocked, the follow acts on nothing", async () => {
      const [m, a] = [await setUp("Max"), await setUp("Ana")];
      const aToM = await delegate(a, m);
      // a second live link, to DM v2, the first never disabled
      const v2 = await deriveDelegationManager(CHAIN, m.address, 2);
      publish(
        m.address,
        await signManagerLink(
          m.wallet,
          await buildManagerLink({
            config,
            wallet: m.address,
            capPerQuest: LINK_CAP,
            manager: v2,
          }),
          CHAIN,
        ),
      );

      const active = await activeManager({ config, client, links }, m.address);
      expect(active.kind).toBe("ambiguous");
      expect(
        planSetup(await readSetupState(setupContext(), m.address), SETUP),
      ).toEqual({ kind: "blocked", reason: "ambiguous-manager-link" });
      expect(
        await detectRecovery({ config, client, keys, links }, m.address),
      ).toEqual({ kind: "ambiguous-manager-link" });
      const own = await planOwnVote(
        { config, client, links, storage: keys },
        {
          wallet: m.address,
          questId: QUESTS.E2E.id,
          entryOf: await entryOf([QUESTS.E2E.entryA]),
          slippageBps: SLIPPAGE_BPS,
          entries: [{ termId: QUESTS.E2E.entryA, side: "for", amount: VOTE }],
        },
      );
      expect(own).toMatchObject({
        kind: "wallet",
        reason: "ambiguous-manager-link",
      });

      const ctx = followCtx(a.link);
      const plan = await planFollow(ctx, [
        { delegation: aToM, delegateWallet: m.address },
      ]);
      expect(plan.map((p) => p.kind)).toEqual(["ambiguous"]);
      const nonce = await client.getTransactionCount({
        address: a.key.address,
      });
      expect(
        (
          await runFollow(ctx, plan, {
            key: a.key,
            submitter: keyOf(a.key),
            enabled: true,
          })
        ).map((o) => o.kind),
      ).toEqual(["unchanged"]);
      expect(await client.getTransactionCount({ address: a.key.address })).toBe(
        nonce,
      );
      expect(await isDisabled(client, getDelegationHashOffchain(aToM))).toBe(
        false,
      );
    });

    // ------------------------------------------------------------------ E. Forgeries and reading

    it("E1: forgeries are refused on chain or by verifyManagerChain, with the named fault", async () => {
      const [m, s, z] = [
        await setUp("Max"),
        await setUp("Saulo"),
        await setUp("Zet"),
      ];
      const mToS = await delegate(m, s);
      e = { m, s, z, mToS };
      const quest = QUESTS.E2E;
      const before = await shares(m.address, quest.entryA);
      const honest = buildRelay({
        config,
        parent: mToS,
        carrierManager: s.manager.address,
        nextManager: z.manager.address,
        delegateLink: await linkOf(z),
      });

      // a relay signed by a key that is not a signer of Saulo's DM
      const stranger = await signDelegationWithKey(
        createManagerKey(),
        honest,
        CHAIN,
      );
      expect(await verify([stranger, mToS, m.link], z.manager.address)).toEqual(
        { ok: false, fault: { kind: "bad-signature", index: 0 } },
      );
      expect(
        await tryCarried(z.key, m.address, [stranger, mToS, m.link], quest),
      ).toMatchObject({
        ok: false,
        reason: "InvalidERC1271Signature",
        hash: null,
      });

      // forgery: a manager link whose delegator is Max's wallet, not his voting account (the services build only the VA's)
      const unsigned = await buildManagerLink({
        config,
        wallet: m.address,
        capPerQuest: LINK_CAP,
        manager: m.manager,
      });
      const fromWallet = await signDelegation(
        m.wallet,
        { ...unsigned, delegator: m.address },
        CHAIN,
      );
      expect(await verify([fromWallet], m.manager.address)).toEqual({
        ok: false,
        fault: {
          kind: "root-not-voting-account",
          delegator: m.address,
          expected: m.votingAccount,
        },
      });
      const notFromVa = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: await ownCall(m.address, fromWallet, quest),
        key: keyAccount(m.key),
        submitter: keyOf(m.key),
      });
      expect(notFromVa).toMatchObject({
        ok: false,
        reason: `ManagerLinkNotFromVotingAccount(${m.address}, ${m.votingAccount})`,
        hash: null,
      });

      // forgery: a relay whose terms name Zet's wallet as the owner (buildRelay keeps the parent's)
      const terms = decodeEnforcerTerms(honest.caveats[0].terms);
      if (terms?.kind !== "linked") throw new Error("Not linked terms");
      const otherWallet = await signDelegationWithKey(
        s.key,
        {
          ...honest,
          caveats: [
            {
              ...honest.caveats[0],
              terms: encodeLinkedTerms({ ...terms, wallet: z.address }),
            },
          ],
        },
        CHAIN,
      );
      expect(
        await verify([otherWallet, mToS, m.link], z.manager.address),
      ).toEqual({ ok: false, fault: { kind: "mixed-owners", index: 0 } });
      await expect(
        forcedCall(m.address, [otherWallet, mToS, m.link], quest),
      ).rejects.toThrow(/does not name the voice's wallet/);

      // forgery: the wallet word with non-zero upper bytes: viem reads Max's address, Solidity's abi.decode reverts
      const dirty: Hex = `0x${"ff"}${honest.caveats[0].terms.slice(4)}`;
      const nonCanonical = await signDelegationWithKey(
        s.key,
        { ...honest, caveats: [{ ...honest.caveats[0], terms: dirty }] },
        CHAIN,
      );
      expect(
        await verify([nonCanonical, mToS, m.link], z.manager.address),
      ).toEqual({
        ok: false,
        fault: { kind: "non-canonical-terms", index: 0 },
      });
      expect(
        await tryCarried(z.key, m.address, [nonCanonical, mToS, m.link], quest),
      ).toMatchObject({ ok: false, hash: null });

      // forgery: Max's key signs a delegation to ANY_DELEGATE (buildDelegation refuses no delegate, the app never names it)
      const open = await signDelegationWithKey(
        m.key,
        {
          ...buildDelegation({
            config,
            managerLink: m.link,
            delegateManager: s.manager.address,
            delegateLink: null,
            domainId: config.collectionId,
            capPerQuest: DELEGATION_CAP,
          }),
          delegate: ANY_BENEFICIARY,
        },
        CHAIN,
      );
      expect(await verify([open, m.link], s.manager.address)).toEqual({
        ok: false,
        fault: { kind: "any-delegate", index: 0 },
      });
      // on chain any DM may redeem it: the enforcer reads no registry (ADR 0037), the refusal is the app's and the publisher's
      const openCall = {
        ...(await forcedCall(m.address, [open, m.link], quest)),
        redeemer: s.manager.address,
      };
      expect(await simulateRedemption(client, openCall)).toEqual({ ok: true });
      expect(
        await checkManagerPublication(client, config, {
          chainId: CHAIN,
          kind: "delegation",
          from: m.address,
          to: s.address,
          delegation: open,
        }),
      ).toMatchObject({
        ok: false,
        fault: { kind: "delegate-not-a-manager" },
      });
      expect(await shares(m.address, quest.entryA)).toBe(before);
    });

    it("E2: the owner withdraws a position a delegate cast; the voting account cannot", async () => {
      const { m, s, mToS } = e;
      const quest = QUESTS.E2E;
      await voteCarried(
        s.address,
        s.key,
        quest,
        [mToS, m.link],
        m.address,
        "E2: Saulo votes Max",
      );
      const held = await shares(m.address, quest.entryA);
      // the app's `redeem` hook call, from the voting account: the MultiVault refuses it
      const redeem: WalletCall & { data: Hex } = {
        to: config.multivault,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "redeem",
          args: [m.address, quest.entryA, curveId, held, 0n],
        }),
        value: 0n,
      };
      expect(
        await preflightCall(client, m.votingAccount, redeem),
      ).toMatchObject({ ok: false, reason: "MultiVault_RedeemerNotApproved" });
      expect(await shares(m.address, quest.entryA)).toBe(held);
      const balance = await client.getBalance({ address: m.address });
      const receipt = await send(m.wallet, redeem);
      expect(await shares(m.address, quest.entryA)).toBe(0n);
      expect(await client.getBalance({ address: m.address })).toBeGreaterThan(
        balance - receipt.gasUsed * receipt.effectiveGasPrice,
      );
    });

    it("E3: publication: a v1 payload, a delegate not a DM of `to`, a relay with no published parent, a re-signed delegation republished under its hash", async () => {
      const { m, s, z, old, resigned, relay: sToZ, oldKey, newKey } = d5;
      const atomIds = new Map<string, Hex>();
      for (const wallet of [m.address, s.address, z.address]) {
        const real = await client.readContract({
          address: config.multivault,
          abi: multivaultV2Abi,
          functionName: "calculateAtomId",
          args: [stringToHex(getAddress(wallet))],
        });
        atomIds.set(real.toLowerCase(), world.atomOf(wallet));
      }
      // the faked indexer keys accounts by its own atom ids: the vault's real ones, asked by the readers, are mapped to them
      const translate = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(translate);
        if (typeof value === "string")
          return atomIds.get(value.toLowerCase()) ?? value;
        if (value && typeof value === "object")
          return Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, translate(v)]),
          );
        return value;
      };
      const ctxOf = (rows: world.Row[]): PublishedContext => {
        const fake = world.indexer(rows);
        const gql: GraphqlRequest = (query, variables) =>
          fake(query, translate(variables) as Record<string, unknown>); // translate keeps the shape
        return {
          gql,
          client,
          config,
          predicateId: world.PREDICATE,
          managerPredicateId: world.MANAGER_PREDICATE,
          publisher: null,
        };
      };
      const pub = (
        kind: ManagerPublication["kind"],
        from: Party,
        to: Party,
        delegation: SignedDelegation,
      ): ManagerPublication => ({
        chainId: CHAIN,
        kind,
        from: from.address,
        to: to.address,
        delegation,
      });
      const link = world.row(pub("manager-link", m, m, m.link), {
        at: "2026-12-08T09:00:00+00:00",
      });

      // a version-1 payload: the publisher refuses it unread, the reader too
      const v1 = encodePublication({
        chainId: CHAIN,
        delegation: resigned,
      }).description;
      expect(decodeManagerPublication(v1)).toBeNull();
      const v1Row = {
        ...world.row(pub("delegation", m, s, resigned)),
        description: v1,
      };
      expect(
        await findCarriedThroughManager(ctxOf([link, v1Row]), s.address),
      ).toMatchObject([{ usable: false, fault: { kind: "unreadable" } }]);

      // a delegate that is not a DM of the wallet `to` names
      const misnamed = pub("delegation", m, z, resigned);
      const notAManager = {
        kind: "delegate-not-a-manager",
        delegate: s.manager.address,
        wallet: z.address,
      };
      expect(await checkManagerPublication(client, config, misnamed)).toEqual({
        ok: false,
        fault: notAManager,
      });
      expect(
        await findCarriedThroughManager(
          ctxOf([link, world.row(misnamed)]),
          z.address,
        ),
      ).toMatchObject([
        { usable: false, fault: { kind: "publication", fault: notAManager } },
      ]);

      // a relay whose parent is not published
      const relayed = pub("relay", s, z, sToZ);
      const relayRow = world.row(relayed, { at: "2026-12-08T12:00:00+00:00" });
      expect(
        await checkPublicationThroughManager(ctxOf([link]), relayed),
      ).toEqual({ ok: false, fault: { kind: "parent-missing" } });
      expect(
        await findCarriedThroughManager(ctxOf([link, relayRow]), z.address),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);

      // re-signed under the same hash: the old row (void signature) is the newest, the valid one still wins
      const resignedRow = world.row(pub("delegation", m, s, resigned), {
        at: "2026-12-08T10:00:00+00:00",
      });
      const oldRow = world.row(pub("delegation", m, s, old), {
        at: "2026-12-08T11:00:00+00:00",
      });
      const ctx = ctxOf([link, resignedRow, oldRow, relayRow]);
      expect(
        await checkPublicationThroughManager(ctx, pub("delegation", m, s, old)),
      ).toEqual({
        ok: false,
        fault: { kind: "publication", fault: { kind: "bad-signature" } },
      });
      expect(
        await signsForDelegator(
          client,
          pub("delegation", m, s, resigned),
          oldKey.address,
        ),
      ).toBe(false);
      expect(
        await signsForDelegator(
          client,
          pub("delegation", m, s, resigned),
          newKey.address,
        ),
      ).toBe(true);
      const carried = await findCarriedThroughManager(ctx, s.address);
      expect(carried.map((c) => (c.usable ? "usable" : c.fault.kind))).toEqual([
        "publication",
        "usable",
      ]);
      const [found] = await findCarriedThroughManager(ctx, z.address);
      expect(found).toMatchObject({
        usable: true,
        kind: "relay",
        owner: m.address,
        wallets: [m.address, s.address, z.address],
      });
      if (!found.usable) return;
      expect(found.chain.map((d) => d.signature)).toEqual([
        sToZ.signature,
        resigned.signature,
        m.link.signature,
      ]);
    });

    it("E4: attribution across DM versions, an unknown DM, an own vote and delegated votes in one transaction", async () => {
      // across versions: Max's DM v2 cast Ana's voice (D7), credited to Max's wallet
      const { m: m7, a: a7, v2, voteHash } = d7;
      const [redemption] = (await readRedemptions(client, [voteHash]))[
        voteHash.toLowerCase()
      ];
      expect(redemption).toMatchObject({
        rootDelegator: a7.votingAccount,
        redeemer: v2.address,
      });
      const signal = {
        deposit: {
          sender_id: a7.votingAccount,
          receiver_id: a7.address,
          receiver: null,
        },
      };
      const known = await deriveManagers(CHAIN, [m7.address, a7.address]);
      expect(signalCast(signal, [redemption], known)).toEqual({
        kind: "delegated",
        delegate: m7.address,
      });
      expect(
        (await castsOn(QUESTS.E2E, [a7], [m7.address, a7.address])).map((c) => [
          c.member,
          c.delegate,
        ]),
      ).toEqual([[a7.address, m7.address]]);
      // an unknown DM: no candidate wallet owns it, the DM's own address is credited (ADR 0044)
      const unknown = await deriveManagers(CHAIN, [a7.address]);
      expect(signalCast(signal, [redemption], unknown)).toEqual({
        kind: "delegated",
        delegate: v2.address,
      });
      expect(
        (await castsOn(QUESTS.E2E, [a7], [a7.address])).map((c) => [
          c.member,
          c.delegate,
        ]),
      ).toEqual([[a7.address, v2.address]]);

      // Saulo's own vote and Max's voice in one redemption by Saulo's DM
      const { m, s, mToS } = e;
      const quest = QUESTS.Y;
      const call = buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain: [s.link],
            wallet: s.address,
            deposits: [{ termId: quest.entryA, assets: VOTE, minShares: 0n }],
          },
          {
            chain: [mToS, m.link],
            wallet: m.address,
            deposits: [{ termId: quest.entryA, assets: VOTE, minShares: 0n }],
          },
        ],
        quest: {
          config,
          questId: quest.id,
          entryOf: await entryOf([quest.entryA]),
          startsOn: window.startsOn,
          endsOn: window.endsOn,
        },
      });
      const [mBefore, sBefore] = [
        await shares(m.address, quest.entryA),
        await shares(s.address, quest.entryA),
      ];
      const result = await redeemThroughManager(client, {
        chainId: CHAIN,
        call,
        key: keyAccount(s.key),
        submitter: keyOf(s.key),
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.hash) throw new Error("No transaction sent");
      await recordGas(
        "E4: Saulo’s own vote and Max’s voice in one redemption",
        result.hash,
      );
      expect(await shares(m.address, quest.entryA)).toBeGreaterThan(mBefore);
      expect(await shares(s.address, quest.entryA)).toBeGreaterThan(sBefore);

      const redemptions = (await readRedemptions(client, [result.hash]))[
        result.hash.toLowerCase()
      ];
      // one `RedeemedDelegation` per link redeemed: Saulo's manager link, then Max's delegation and manager link
      expect(redemptions.map((r) => [r.rootDelegator, r.redeemer])).toEqual([
        [s.votingAccount, s.manager.address],
        [m.votingAccount, s.manager.address],
        [m.votingAccount, s.manager.address],
      ]);
      const managers = await deriveManagers(CHAIN, [m.address, s.address]);
      expect(
        signalCast(
          {
            deposit: {
              sender_id: s.votingAccount,
              receiver_id: s.address,
              receiver: null,
            },
          },
          redemptions,
          managers,
        ),
      ).toEqual({ kind: "own" });
      expect(
        signalCast(
          {
            deposit: {
              sender_id: m.votingAccount,
              receiver_id: m.address,
              receiver: null,
            },
          },
          redemptions,
          managers,
        ),
      ).toEqual({
        kind: "delegated",
        delegate: s.address,
      });
      const casts = (
        await castsOn(quest, [m, s], [m.address, s.address])
      ).filter((c) => c.txHash.toLowerCase() === result.hash.toLowerCase());
      expect(casts.map((c) => [c.member, c.delegate])).toEqual([
        [m.address, s.address],
      ]);
    });

    it("every user operation stayed within its fixed gas limits", () => {
      expect(gasLines.length).toBeGreaterThan(0);
      for (const line of gasLines) {
        expect(line.verificationUsed).toBeLessThanOrEqual(
          line.verificationLimit,
        );
        expect(line.callUsed).toBeLessThanOrEqual(line.callLimit);
      }
      if (GAS_REPORT) {
        const json = (value: unknown) =>
          JSON.stringify(
            value,
            (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
            2,
          );
        writeFileSync(GAS_REPORT, json({ gasLines }));
      }
    });
  },
);
