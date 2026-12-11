import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
/**
 * Fork scenarios A (the loop) and B (chain shapes) of
 * spec/plan/delegation-account-scenarios.md, run through the step 4 services
 * on an anvil fork of Intuition testnet 13579, against the deployed
 * `QuestVoteEnforcer` (`deployments/13579.json`), the real MultiVault,
 * DelegationAccount, EntryPoint and DeleGators. Every call is built by the
 * app's services; nothing here hand-builds calldata.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8573
 *   FORK_RPC_URL=http://127.0.0.1:8573 bunx vitest run scenarios-loop.fork
 *
 * The fork's clock is set inside the quests' delegation windows first, so the
 * suite does not depend on the day it runs. FORK_GAS_REPORT=<path> writes the
 * call gas of each redemption against its limit as JSON (ADR 0046).
 * Skipped without FORK_RPC_URL.
 * Writes only to the fork.
 */
import { writeFileSync } from "node:fs";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  http,
  isAddressEqual,
  parseEther,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { assert, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import { matchDelegatedCasts } from "../quests/resolution";
import { readDelegationEvents } from "../quests/resolution-reads";
import type { ScheduleCandidate } from "../quests/schedule";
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
import { castCarrierVote, planCarrierVote } from "./carrier-vote";
import { findCycle } from "./cycles";
import { planDelegateVote, type CarriedChain } from "./delegate-vote";
import { readRedemptions, signalCast } from "./delegated-votes";
import type { DelegationAccount } from "./delegation-account";
import {
  readDelegationWindow,
  type DelegationWindow,
} from "./delegation-window";
import { buildDelegation, buildRelay } from "./delegations";
import { loadQuestVoteEnforcer } from "./deployments";
import { FRAMEWORK } from "./framework";
import { deriveManagers } from "./manager-attribution";
import {
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "./manager-key";
import { loadManagerKey, type KeyStorage } from "./manager-key-store";
import {
  buildManagerLink,
  delegateLinkOf,
  signManagerLink,
  type DelegateLink,
} from "./manager-link";
import { castOwnVote, planOwnVote } from "./own-vote";
import {
  readEntryWitness,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { redeemThroughManager } from "./redemption";
import { isDisabled, revokeDelegation } from "./revocation";
import type { SignedDelegation } from "./signing";
import { keySubmitter, type Submitter } from "./user-operation";
import { buildVotesCall, type RedeemCall } from "./vote";
import type { WalletCall } from "./voting-account";

const RPC = process.env.FORK_RPC_URL;
const GAS_REPORT = process.env.FORK_GAS_REPORT;
const CHAIN = intuitionTestnet.id;
/** Explicit gas for the wallets' own transactions: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

/** Any positive amounts do here; the user types them in the app (spec "Setup"). */
const AMOUNTS = { budget: parseEther("5"), float: parseEther("1") };
const LINK_CAP = parseEther("2");
const DELEGATION_CAP = parseEther("1");
const VOTE = parseEther("0.2");
const SLIPPAGE_BPS = 100n;
/** Both popup savers, on by default (ADR 0056). */
const SETUP: SetupOptions = { floatFirst: true, deployByInitCode: true };
/** The fixed call gas of one redeemed chain, beside the 500,000 base (ADR 0046, `vote.ts`). */
const GAS_PER_CHAIN = 1_000_000n;
const REDEEM_BASE_GAS = 500_000n;

type Quest = {
  id: Hex;
  entryA: Hex;
  entryB: Hex;
  startsOn: string;
  endsOn: string;
};

/**
 * Quests of the collection and two entries each, `(entry, best of, quest)`
 * term ids and schedule timestamps from 13579's indexer on 2026-12-08
 * (scratchpad q-entries-out.json). E2E, Y and Z share one schedule; W has its own.
 */
const QUESTS = {
  E2E: {
    id: "0x5a3b92868c5fe6b2fb5153022ed0977cd59b80a905158042864806cccb512322",
    entryA:
      "0x36098f5a2fc0e42d353e1ee5dedd3d39c34a2be4caba131ab6808e8742a3ce3b",
    entryB:
      "0xde10b63e7ff1899680129c7688d6bba0a4b4dcdc26688cd3841e910a486c047f",
    startsOn: "1796169600",
    endsOn: "1797033599",
  },
  Y: {
    id: "0xa8254390aa3dd7e68fd38a5e192872f6a490ed6c8adcdaf87444663da851e6d3",
    entryA:
      "0xb7f115a6884907d080f56d100541debec1577846dbddd6fa61c69cf8172395e9",
    entryB:
      "0xd8240a5e5a56996993186f96c024d5a030a0a78310514db045e0eb97d32eb059",
    startsOn: "1796169600",
    endsOn: "1797033599",
  },
  Z: {
    id: "0x48247e7c4eafb4eb6ca416bd17d2545ab93a8fcf7935f1d45fb63f15d2e038c8",
    entryA:
      "0x04d88a24d45df038b759747c5e0e7864b567d28ee4d122936a85e4d25b44f165",
    entryB:
      "0x33d593d7acc12af9cc8776fd8b589009d40d98b421fc242b7cd7e1fe87330a8a",
    startsOn: "1796169600",
    endsOn: "1797033599",
  },
  W: {
    id: "0x1c60bb00c33f779d7cd88a90b3eb853bb52770839fe3adf29e88da82b0a918f8",
    entryA:
      "0xaddaaa5ce206469fff82727af06d655a904f4abbb62ffbd021f00b1301b1d2a1",
    entryB:
      "0xb7992233ec050e60e3ac17c2237025c45780958cced07c106ab8ccb27d5967ed",
    startsOn: "1796256000",
    endsOn: "1796774399",
  },
} as const satisfies Record<string, Quest>;
/** The enforcer's admins (`deployments/13579.json`): whichever holds a quest's schedule atoms. */
const SCHEDULE_ADMINS: Address[] = [
  "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
  "0x868fE5943fc9F1f515b72601951eFA20B693Daf0",
];
/**
 * 2026-12-07 01:33:20 UTC: inside every quest's delegate window above
 * (start + 3 days to end - 1 day; W's closes 2026-12-07 23:59:59).
 */
const IN_WINDOWS = 1796600000n;

type Wallet = ReturnType<
  typeof createWalletClient<
    ReturnType<typeof http>,
    typeof intuitionTestnet,
    PrivateKeyAccount
  >
>;

/** A user once set up: its wallet, browser key, DA and signed manager link. */
type Party = {
  name: string;
  address: Address;
  wallet: Wallet;
  votingAccount: Address;
  key: ManagerKey;
  manager: DelegationAccount;
  link: SignedDelegation;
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
const rpcResult = z.object({ result: z.unknown() });
const flatten = (frame: Frame): Frame[] => [
  frame,
  ...(frame.calls ?? []).flatMap(flatten),
];

/** What a redemption's user operation used: the whole transaction, and the DA's execution against its call limit. */
type GasLine = {
  label: string;
  txGasUsed: bigint;
  callUsed: bigint;
  callLimit: bigint;
};

describe.skipIf(!RPC)(
  "delegation account scenarios A and B on a 13579 fork",
  { timeout: 1_800_000 },
  () => {
    let client: PublicClient;
    let anvil: ReturnType<typeof createTestClient>;
    let config: QuestVoteEnforcerConfig;
    let deployBlock: bigint;
    let startBlock: bigint;
    let curveId: bigint;
    const windows = new Map<Hex, DelegationWindow & { kind: "scheduled" }>();
    const transport = () => http(RPC);

    const published = new Map<string, SignedDelegation[]>();
    const links = {
      managerLinksOf: async (wallet: Address) =>
        published.get(wallet.toLowerCase()) ?? [],
    };
    const stored = new Map<string, string>();
    const keys: KeyStorage = {
      get: async (id) => stored.get(id) ?? null,
      set: async (id, value) => void stored.set(id, value),
      delete: async (id) => void stored.delete(id),
    };
    const parties: Party[] = [];
    const gasLines: GasLine[] = [];

    const rpc = async (method: string, params: unknown[]): Promise<unknown> => {
      const response = await fetch(RPC ?? "", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return response.json();
    };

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

    const send = async (wallet: Wallet, call: WalletCall) => {
      const hash = await wallet.sendTransaction({
        to: call.to,
        data: call.data,
        value: call.value,
        gas: GAS,
      });
      expect((await client.waitForTransactionReceipt({ hash })).status).toBe(
        "success",
      );
    };

    const keyOf = (key: ManagerKey): Submitter =>
      keySubmitter(keyAccount(key), intuitionTestnet, transport());
    const setupContext = (): SetupContext => ({
      config,
      client,
      keys,
      links,
      fromBlock: deployBlock,
    });

    /** A fresh wallet through `planSetup`'s steps, as the app runs them. */
    const setUp = async (name: string): Promise<Party> => {
      const wallet = await freshWallet();
      const address = wallet.account.address;
      const plan = planSetup(
        await readSetupState(setupContext(), address),
        SETUP,
      );
      if (plan.kind !== "steps")
        throw new Error(`Setup blocked: ${plan.reason}`);
      let signedOp: Awaited<ReturnType<typeof signAddSignerUserOp>> | null =
        null;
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
            const submitter: Submitter =
              step.signer === "key"
                ? keyOf(key)
                : {
                    address,
                    async send(tx) {
                      const hash = await wallet.sendTransaction(tx);
                      return {
                        hash,
                        receipt: await client.waitForTransactionReceipt({
                          hash,
                        }),
                      };
                    },
                  };
            expect(
              await submitAddSigner({
                chainId: CHAIN,
                op: signedOp,
                submitter,
              }),
            ).toMatchObject({ ok: true });
            break;
          }
          case "sign-manager-link": {
            const link = await buildManagerLink({
              config,
              wallet: address,
              capPerQuest: LINK_CAP,
              manager: state.manager,
            });
            const signed = await signManagerLink(wallet, link, CHAIN);
            published.set(address.toLowerCase(), [
              ...(published.get(address.toLowerCase()) ?? []),
              signed,
            ]);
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
      const party: Party = {
        name,
        address,
        wallet,
        votingAccount: after.votingAccount,
        key,
        manager: after.manager,
        link,
      };
      parties.push(party);
      return party;
    };

    const linkOf = async (party: Party): Promise<DelegateLink> => {
      const result = await delegateLinkOf(config, party.address, party.link);
      if (!result.ok) throw new Error(`Not a manager link: ${result.reason}`);
      return result.delegateLink;
    };

    /** `owner`'s DA delegates to `delegate`'s DA, signed by the owner's browser key. */
    const delegate = async (
      owner: Party,
      to: Party,
      capPerQuest = DELEGATION_CAP,
    ) =>
      signDelegationWithKey(
        owner.key,
        buildDelegation({
          config,
          managerLink: owner.link,
          delegateManager: to.manager.address,
          delegateLink: await linkOf(to),
          domainId: config.collectionId,
          capPerQuest,
        }),
        CHAIN,
      );

    /** `carrier` passes the voice of `parent` on to `next`'s DA, signed by the carrier's browser key. */
    const relay = async (
      carrier: Party,
      parent: SignedDelegation,
      next: Party,
    ) =>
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

    const shares = (who: Address, term: Hex) =>
      client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getShares",
        args: [who, term, curveId],
      });
    const balance = (address: Address) => client.getBalance({ address });
    const entryOf = async (termIds: Hex[]) => {
      const witness = await readEntryWitness(client, {
        multivault: config.multivault,
        termIds,
      });
      if (witness.kind !== "ok")
        throw new Error(`No entry witness: ${witness.kind}`);
      return witness.entryOf;
    };
    const windowOf = (quest: Quest) => {
      const window = windows.get(quest.id);
      if (!window) throw new Error(`Quest ${quest.id} is not scheduled`);
      return window;
    };
    const now = async () => (await client.getBlock()).timestamp;

    /** The delegate's vote for the voices it carries on `termId`, as `planDelegateVote` builds it. */
    const plan = async (
      carrier: Party,
      quest: Quest,
      carried: CarriedChain[],
      amount = VOTE,
      termId: Hex = quest.entryA,
    ) =>
      planDelegateVote(client, {
        config,
        wallet: carrier.address,
        slippageBps: SLIPPAGE_BPS,
        deposits: [{ termId, assets: amount }],
        questId: quest.id,
        entryOf: await entryOf([termId]),
        window: windowOf(quest),
        now: await now(),
        carried,
      });

    /** The redemption the app would send for `chain` if the planner let it: to read the enforcer's own answer. */
    const forcedCall = async (
      owner: Party,
      chain: Delegation[],
      quest: Quest,
    ): Promise<RedeemCall> => {
      const window = windowOf(quest);
      return buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain,
            wallet: owner.address,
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
    };

    /** The DA of `redeemer` runs `call` through its browser key: the app's `redeemThroughManager`. */
    const redeem = (redeemer: Party, call: RedeemCall) =>
      redeemThroughManager(client, {
        chainId: CHAIN,
        call,
        key: keyAccount(redeemer.key),
        submitter: keyOf(redeemer.key),
      });

    /** Redeems and requires success: the transaction hash. */
    const redeemOk = async (
      redeemer: Party,
      call: RedeemCall,
      label: string,
    ): Promise<Hex> => {
      const result = await redeem(redeemer, call);
      expect(result, label).toMatchObject({ ok: true });
      if (!result.ok || !result.hash) throw new Error(`${label}: not sent`);
      await recordGas(label, result.hash);
      return result.hash;
    };

    /** Plans `carrier`'s vote for `carried`, requires every voice cast, and sends it. */
    const voteCarried = async (
      carrier: Party,
      quest: Quest,
      carried: CarriedChain[],
      label: string,
      amount = VOTE,
    ) => {
      const planned = await plan(carrier, quest, carried, amount);
      expect(planned.notCast, label).toEqual([]);
      if (!planned.call) throw new Error(`${label}: no call planned`);
      return { hash: await redeemOk(carrier, planned.call, label), planned };
    };

    /** The planner leaves `chain` out for `reason`, and the forced call is refused by the chain with `refusal`. */
    const expectRefused = async (
      carrier: Party,
      owner: Party,
      chain: Delegation[],
      quest: Quest,
      reason: string,
      refusal: RegExp,
    ) => {
      const planned = await plan(carrier, quest, [
        { chain, owner: owner.address },
      ]);
      expect(planned.call).toBeNull();
      expect(planned.notCast.map((n) => n.reason)).toEqual([reason]);
      const [before, budget] = await Promise.all([
        shares(owner.address, quest.entryA),
        balance(owner.votingAccount),
      ]);
      const result = await redeem(
        carrier,
        await forcedCall(owner, chain, quest),
      );
      expect(result).toMatchObject({ ok: false, hash: null });
      if (result.ok) return;
      expect(result.reason).toMatch(refusal);
      expect("message" in result && result.message).toBeTruthy();
      expect(await shares(owner.address, quest.entryA)).toBe(before);
      expect(await balance(owner.votingAccount)).toBe(budget);
    };

    /** The owner's own vote through its DA, popup-free: the transaction hash. */
    const ownVote = async (
      owner: Party,
      quest: Quest,
      termId: Hex = quest.entryA,
    ) => {
      const planned = await planOwnVote(
        { config, client, links, storage: keys },
        {
          wallet: owner.address,
          questId: quest.id,
          entryOf: await entryOf([termId]),
          slippageBps: SLIPPAGE_BPS,
          entries: [{ termId, side: "for", amount: VOTE }],
        },
      );
      expect(planned.kind).toBe("manager");
      if (planned.kind !== "manager")
        throw new Error(
          `Own vote falls back: ${planned.kind === "wallet" ? planned.reason : "blocked"}`,
        );
      const result = await castOwnVote(client, {
        chainId: CHAIN,
        plan: planned,
        submitter: keyOf(owner.key),
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.ok || !result.hash) throw new Error("Own vote not sent");
      await recordGas(`${owner.name} own vote`, result.hash);
      return { hash: result.hash, planned };
    };

    /** How the deposit `owner`'s VA paid for it in `hash` reads in the app (`signalCast`). */
    const castOf = async (owner: Party, hash: Hex) =>
      signalCast(
        {
          deposit: {
            sender_id: owner.votingAccount,
            receiver_id: owner.address,
            receiver: null,
          },
        },
        (await readRedemptions(client, [hash]))[hash.toLowerCase()],
        await deriveManagers(
          CHAIN,
          parties.map((p) => p.address),
        ),
      );

    /** The resolution's delegated casts on `quest` for `members`, as `[member, delegate, txHash]`. */
    const castsOn = async (
      quest: Quest,
      members: Party[],
      termId: Hex = quest.entryA,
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
        managers: await deriveManagers(
          CHAIN,
          parties.map((p) => p.address),
        ),
        questTermIds: [termId],
        ...events,
      }).map((c) => [c.member, c.delegate, c.txHash.toLowerCase()]);
    };

    /** The DA's execution in `hash` against the call limit it was sent with, from a `callTracer` trace. */
    const recordGas = async (label: string, hash: Hex): Promise<GasLine> => {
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
      const frames = flatten(
        traceResponse.parse(
          await rpc("debug_traceTransaction", [hash, { tracer: "callTracer" }]),
        ).result,
      );
      const toSender = (f: Frame) =>
        !!f.to && isAddressEqual(f.to as Address, userOp.sender); // callTracer addresses are hex
      const fromEntryPoint = (f: Frame) =>
        isAddressEqual(f.from as Address, FRAMEWORK.entryPoint); // callTracer addresses are hex
      const line: GasLine = {
        label,
        txGasUsed: receipt.gasUsed,
        callUsed: frames
          .filter(
            (f) =>
              fromEntryPoint(f) &&
              toSender(f) &&
              f.input.toLowerCase() === userOp.callData.toLowerCase(),
          )
          .reduce((sum, f) => sum + BigInt(f.gasUsed), 0n),
        callLimit: BigInt(userOp.accountGasLimits) & ((1n << 128n) - 1n),
      };
      expect(line.callUsed).toBeGreaterThan(0n);
      expect(line.callUsed).toBeLessThanOrEqual(line.callLimit);
      gasLines.push(line);
      return line;
    };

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
      // evm_setTime, not evm_setNextBlockTimestamp: the fork's head may already be past the windows,
      // and only anvil's setTime moves the clock back
      rpcResult.parse(await rpc("evm_setTime", [Number(IN_WINDOWS)]));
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
      const candidates = (timestamp: string): ScheduleCandidate[] =>
        SCHEDULE_ADMINS.map((admin) => ({
          timestamp,
          admin,
          seconds: Number(timestamp),
        }));
      for (const quest of Object.values(QUESTS)) {
        const read = await readDelegationWindow(client, {
          config,
          questId: quest.id,
          candidates: {
            startsOn: candidates(quest.startsOn),
            endsOn: candidates(quest.endsOn),
          },
        });
        if (read.kind !== "scheduled")
          throw new Error(`Quest ${quest.id} is not scheduled on 13579`);
        if (!(read.opensAt <= IN_WINDOWS && IN_WINDOWS <= read.closesAt))
          throw new Error(
            `Quest ${quest.id}'s delegation window misses the test time`,
          );
        windows.set(quest.id, read);
      }
    });

    // ------------------------------------------------------------------ A. the loop

    let max: Party;
    let saulo: Party;
    let zet: Party;
    let maxToSaulo: SignedDelegation;
    let sauloToZet: SignedDelegation;

    it("A1. Max → Saulo → Zet: Zet votes, Saulo stops the relay, Saulo votes, Max revokes, Max votes his own", async () => {
      [max, saulo, zet] = [
        await setUp("Max"),
        await setUp("Saulo"),
        await setUp("Zet"),
      ];
      maxToSaulo = await delegate(max, saulo);
      sauloToZet = await relay(saulo, maxToSaulo, zet);
      const [Q1, Q2, Q3] = [QUESTS.E2E, QUESTS.Y, QUESTS.Z];
      const zetChain = [sauloToZet, maxToSaulo, max.link];
      const sauloChain = [maxToSaulo, max.link];

      // Zet votes Q1 with Max's voice, through Saulo's relay
      let [before, budget] = await Promise.all([
        shares(max.address, Q1.entryA),
        balance(max.votingAccount),
      ]);
      const zetVote = await voteCarried(
        zet,
        Q1,
        [{ chain: zetChain, owner: max.address }],
        "A1 Zet votes Max (3 links)",
      );
      expect(await shares(max.address, Q1.entryA)).toBeGreaterThan(before);
      expect(await shares(zet.address, Q1.entryA)).toBe(0n);
      expect(await balance(max.votingAccount)).toBe(budget - VOTE);

      // Saulo stops the relay: Zet's next vote is refused
      const stopped = await revokeDelegation(client, {
        chainId: CHAIN,
        manager: saulo.manager.address,
        delegation: sauloToZet,
        key: keyAccount(saulo.key),
        submitter: keyOf(saulo.key),
      });
      expect(stopped).toMatchObject({ ok: true });
      expect(
        await isDisabled(client, getDelegationHashOffchain(sauloToZet)),
      ).toBe(true);
      await expectRefused(
        zet,
        max,
        zetChain,
        Q2,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );

      // Saulo votes Q2 himself with Max's voice
      [before, budget] = await Promise.all([
        shares(max.address, Q2.entryA),
        balance(max.votingAccount),
      ]);
      const sauloVote = await voteCarried(
        saulo,
        Q2,
        [{ chain: sauloChain, owner: max.address }],
        "A1 Saulo votes Max (2 links)",
      );
      expect(await shares(max.address, Q2.entryA)).toBeGreaterThan(before);
      expect(await shares(saulo.address, Q2.entryA)).toBe(0n);
      expect(await balance(max.votingAccount)).toBe(budget - VOTE);

      // Max revokes Saulo: Saulo's next vote is refused
      const revoked = await revokeDelegation(client, {
        chainId: CHAIN,
        manager: max.manager.address,
        delegation: maxToSaulo,
        key: keyAccount(max.key),
        submitter: keyOf(max.key),
      });
      expect(revoked).toMatchObject({ ok: true });
      await expectRefused(
        saulo,
        max,
        sauloChain,
        Q3,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );

      // Max votes his own on Q3
      before = await shares(max.address, Q3.entryA);
      const own = await ownVote(max, Q3);
      expect(await shares(max.address, Q3.entryA)).toBeGreaterThan(before);

      // the resolution credits Zet on Q1, then Saulo on Q2; Max's own vote is not delegated
      expect(await castsOn(Q1, [max])).toEqual([
        [max.address, zet.address, zetVote.hash.toLowerCase()],
      ]);
      expect(await castsOn(Q2, [max])).toEqual([
        [max.address, saulo.address, sauloVote.hash.toLowerCase()],
      ]);
      expect(await castsOn(Q3, [max])).toEqual([]);
      expect(await castOf(max, zetVote.hash)).toEqual({
        kind: "delegated",
        delegate: zet.address,
      });
      expect(await castOf(max, sauloVote.hash)).toEqual({
        kind: "delegated",
        delegate: saulo.address,
      });
      expect(await castOf(max, own.hash)).toEqual({ kind: "own" });
    });

    it("A2. on a second quest after the revocation, nothing delegated passes and Max’s own vote does", async () => {
      const quest = QUESTS.W;
      await expectRefused(
        zet,
        max,
        [sauloToZet, maxToSaulo, max.link],
        quest,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
      await expectRefused(
        saulo,
        max,
        [maxToSaulo, max.link],
        quest,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
      const before = await shares(max.address, quest.entryA);
      const own = await ownVote(max, quest);
      expect(await shares(max.address, quest.entryA)).toBeGreaterThan(before);
      expect(await castOf(max, own.hash)).toEqual({ kind: "own" });
      expect(await castsOn(quest, [max])).toEqual([]);
    });

    it("A3. Max delegates to Saulo again (new salt): the new delegation votes, the old hash stays refused", async () => {
      const quest = QUESTS.W;
      const again = await delegate(max, saulo);
      expect(again.salt).not.toBe(maxToSaulo.salt);
      expect(getDelegationHashOffchain(again)).not.toBe(
        getDelegationHashOffchain(maxToSaulo),
      );
      expect(await isDisabled(client, getDelegationHashOffchain(again))).toBe(
        false,
      );

      const [before, budget] = await Promise.all([
        shares(max.address, quest.entryA),
        balance(max.votingAccount),
      ]);
      const vote = await voteCarried(
        saulo,
        quest,
        [{ chain: [again, max.link], owner: max.address }],
        "A3 Saulo votes Max (new delegation)",
      );
      expect(await shares(max.address, quest.entryA)).toBeGreaterThan(before);
      expect(await balance(max.votingAccount)).toBe(budget - VOTE);
      expect(await castsOn(quest, [max])).toEqual([
        [max.address, saulo.address, vote.hash.toLowerCase()],
      ]);

      expect(
        await isDisabled(client, getDelegationHashOffchain(maxToSaulo)),
      ).toBe(true);
      await expectRefused(
        saulo,
        max,
        [maxToSaulo, max.link],
        QUESTS.E2E,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
    });

    // ------------------------------------------------------------------ B. chain shapes

    it("B1. depth: Max → D1 → … → D5; each depth votes, D5 last, gas per depth within the per-chain limit", async () => {
      const owner = await setUp("B1 Max");
      const ds: Party[] = [];
      for (let i = 1; i <= 5; i++) ds.push(await setUp(`D${i}`));
      // leaf-first chains: depth k is D_k's chain, k + 1 links with the manager link
      const chains: SignedDelegation[][] = [
        [await delegate(owner, ds[0]), owner.link],
      ];
      for (let i = 1; i < 5; i++)
        chains.push([
          await relay(ds[i - 1], chains[i - 1][0], ds[i]),
          ...chains[i - 1],
        ]);

      const quest = QUESTS.E2E;
      const depthGas: GasLine[] = [];
      // D5's vote is the one kept, outside a snapshot: its cast is read before the loop moves on
      let kept: { casts: unknown; hash: Hex } | undefined;
      for (let k = 0; k < 5; k++) {
        // every depth shares the first link's use flag on the quest: each but D5's runs in a snapshot
        const last = k === 4;
        const snapshot = last ? null : await anvil.snapshot();
        const before = await shares(owner.address, quest.entryA);
        const { hash } = await voteCarried(
          ds[k],
          quest,
          [{ chain: chains[k], owner: owner.address }],
          `B1 depth ${k + 1} (${k + 2} links)`,
        );
        expect(await shares(owner.address, quest.entryA)).toBeGreaterThan(
          before,
        );
        expect(await shares(ds[k].address, quest.entryA)).toBe(0n);
        const line = gasLines[gasLines.length - 1];
        expect(line.label).toBe(`B1 depth ${k + 1} (${k + 2} links)`);
        // one chain's operation has 500,000 + 1,000,000 call gas (ADR 0046); recordGas checks it holds
        expect(line.callLimit).toBe(REDEEM_BASE_GAS + GAS_PER_CHAIN);
        depthGas.push(line);
        if (last) kept = { casts: await castsOn(quest, [owner]), hash };
        if (snapshot) await anvil.revert({ id: snapshot });
      }
      assert(kept, "D5 votes last");
      expect(kept.casts).toEqual([
        [owner.address, ds[4].address, kept.hash.toLowerCase()],
      ]);
      // each relay deeper costs more
      for (let k = 1; k < 5; k++)
        expect(depthGas[k].callUsed).toBeGreaterThan(depthGas[k - 1].callUsed);

      // two depth-5 chains in one call: the per-chain formula must still cover them
      const second = await setUp("B1 Max 2");
      const pair: SignedDelegation[] = [
        await delegate(second, ds[0]),
        second.link,
      ];
      for (let i = 1; i < 5; i++)
        pair.unshift(await relay(ds[i - 1], pair[0], ds[i]));
      const both = await voteCarried(
        ds[4],
        QUESTS.Y,
        [
          { chain: chains[4], owner: owner.address },
          { chain: pair, owner: second.address },
        ],
        "B1 two depth-5 chains (6 links each)",
      );
      expect(both.planned.casts).toHaveLength(2);
      expect(gasLines[gasLines.length - 1].callLimit).toBe(
        REDEEM_BASE_GAS + 2n * GAS_PER_CHAIN,
      );
    });

    it("B2. fan-out: Max delegates to Saulo, Ana and Bob; each votes the same quest within its own cap", async () => {
      const owner = await setUp("B2 Max");
      const delegates = [
        await setUp("B2 Saulo"),
        await setUp("B2 Ana"),
        await setUp("B2 Bob"),
      ];
      const caps = [parseEther("0.3"), parseEther("0.25"), parseEther("1")];
      const delegations = await Promise.all(
        delegates.map((d, i) => delegate(owner, d, caps[i])),
      );
      const quest = QUESTS.Y;
      const amount = parseEther("0.5");
      const hashes: Hex[] = [];
      for (const [i, d] of delegates.entries()) {
        const [before, budget] = await Promise.all([
          shares(owner.address, quest.entryA),
          balance(owner.votingAccount),
        ]);
        const { hash, planned } = await voteCarried(
          d,
          quest,
          [{ chain: [delegations[i], owner.link], owner: owner.address }],
          `B2 ${d.name}`,
          amount,
        );
        // each vote is scaled to its own delegation's cap, whatever the others used
        const spent = caps[i] < amount ? caps[i] : amount;
        expect(planned.casts.map((c) => [c.cap, c.scaled])).toEqual([
          [caps[i], caps[i] < amount],
        ]);
        expect(await balance(owner.votingAccount)).toBe(budget - spent);
        expect(await shares(owner.address, quest.entryA)).toBeGreaterThan(
          before,
        );
        hashes.push(hash);
      }
      // each delegation used once: a second vote by each is left out, and the enforcer refuses it
      for (const [i, d] of delegates.entries()) {
        await expectRefused(
          d,
          owner,
          [delegations[i], owner.link],
          quest,
          "used",
          /^DelegationAlreadyUsed/,
        );
      }
      const casts = await castsOn(quest, [owner]);
      expect(casts).toEqual(
        delegates.map((d, i) => [
          owner.address,
          d.address,
          hashes[i].toLowerCase(),
        ]),
      );
    });

    it("B3. fan-in: Saulo votes Max’s, Ana’s and Bob’s voices with his own in one redemption", async () => {
      const carrier = await setUp("B3 Saulo");
      const owners = [
        await setUp("B3 Max"),
        await setUp("B3 Ana"),
        await setUp("B3 Bob"),
      ];
      const carried = await Promise.all(
        owners.map(async (o) => ({
          chain: [await delegate(o, carrier), o.link],
          owner: o.address,
        })),
      );
      const quest = QUESTS.Z;
      const terms = [quest.entryA, quest.entryB];

      // one plan (ADR 0059): Saulo's own lines first, then each voice on the same terms,
      // each floored after the deposits before it in the call
      const planned = await planCarrierVote(
        { config, client, links, storage: keys },
        {
          wallet: carrier.address,
          questId: quest.id,
          entryOf: await entryOf(terms),
          slippageBps: SLIPPAGE_BPS,
          ownEntries: terms.map((termId) => ({
            termId,
            side: "for" as const,
            amount: VOTE,
          })),
          window: windowOf(quest),
          now: await now(),
          carried,
        },
      );
      if (planned.kind !== "manager" || !planned.call)
        throw new Error(`Carrier vote not planned: ${planned.kind}`);
      expect(planned.own.kind).toBe("in-call");
      expect(planned.carried.notCast).toEqual([]);
      expect(planned.carried.casts).toHaveLength(3);
      expect(planned.call.callGasLimit).toBe(
        REDEEM_BASE_GAS + 4n * GAS_PER_CHAIN,
      );

      const before = await Promise.all(
        owners.map((o) =>
          Promise.all([
            shares(o.address, quest.entryA),
            shares(o.address, quest.entryB),
            balance(o.votingAccount),
          ]),
        ),
      );
      const [ownA, ownB, ownBudget] = await Promise.all([
        shares(carrier.address, quest.entryA),
        shares(carrier.address, quest.entryB),
        balance(carrier.votingAccount),
      ]);
      const result = await castCarrierVote(client, {
        chainId: CHAIN,
        plan: { ...planned, call: planned.call },
        submitter: keyOf(carrier.key),
      });
      expect(result, "B3 Saulo").toMatchObject({ ok: true });
      if (!result.ok || !result.hash) throw new Error("B3 Saulo: not sent");
      const hash = result.hash;
      await recordGas(
        "B3 Saulo: his own vote and three carried voices on the same terms (4 chains)",
        hash,
      );

      for (const [i, o] of owners.entries()) {
        expect(await shares(o.address, quest.entryA)).toBeGreaterThan(
          before[i][0],
        );
        expect(await shares(o.address, quest.entryB)).toBeGreaterThan(
          before[i][1],
        );
        expect(await balance(o.votingAccount)).toBe(before[i][2] - 2n * VOTE);
        expect(await castOf(o, hash)).toEqual({
          kind: "delegated",
          delegate: carrier.address,
        });
      }
      expect(await shares(carrier.address, quest.entryA)).toBeGreaterThan(ownA);
      expect(await shares(carrier.address, quest.entryB)).toBeGreaterThan(ownB);
      expect(await balance(carrier.votingAccount)).toBe(ownBudget - 2n * VOTE);
      expect(await castOf(carrier, hash)).toEqual({ kind: "own" });
      expect(await castsOn(quest, owners)).toEqual(
        owners.map((o) => [o.address, carrier.address, hash.toLowerCase()]),
      );
      expect(await castsOn(quest, [carrier])).toEqual([]);
    });

    it("B4. two paths from Max to Saulo: the planner offers both, each usable once per quest", async () => {
      const [owner, carrier, ana] = [
        await setUp("B4 Max"),
        await setUp("B4 Saulo"),
        await setUp("B4 Ana"),
      ];
      const direct = await delegate(owner, carrier);
      const toAna = await delegate(owner, ana);
      const viaAna = await relay(ana, toAna, carrier);
      const paths: CarriedChain[] = [
        { chain: [direct, owner.link], owner: owner.address },
        { chain: [viaAna, toAna, owner.link], owner: owner.address },
      ];
      const quest = QUESTS.E2E;
      const [before, budget] = await Promise.all([
        shares(owner.address, quest.entryA),
        balance(owner.votingAccount),
      ]);
      const { hash, planned } = await voteCarried(
        carrier,
        quest,
        paths,
        "B4 Saulo votes both paths (2 + 3 links)",
      );
      expect(planned.casts.map((c) => c.chain.length)).toEqual([2, 3]);
      expect(await balance(owner.votingAccount)).toBe(budget - 2n * VOTE);
      expect(await shares(owner.address, quest.entryA)).toBeGreaterThan(before);
      expect(await castsOn(quest, [owner])).toEqual([
        [owner.address, carrier.address, hash.toLowerCase()],
        [owner.address, carrier.address, hash.toLowerCase()],
      ]);

      const again = await plan(carrier, quest, paths);
      expect(again.call).toBeNull();
      expect(again.notCast.map((n) => n.reason)).toEqual(["used", "used"]);
      await expectRefused(
        carrier,
        owner,
        paths[0].chain,
        quest,
        "used",
        /^DelegationAlreadyUsed/,
      );
      await expectRefused(
        carrier,
        owner,
        paths[1].chain,
        quest,
        "used",
        /^DelegationAlreadyUsed/,
      );
    });

    it("B5. cycle: Max → Saulo → Max’s DA is redeemable, lands on Max’s wallet, and cycles.ts flags it", async () => {
      const [owner, carrier] = [await setUp("B5 Max"), await setUp("B5 Saulo")];
      const toSaulo = await delegate(owner, carrier);
      expect(
        findCycle([{ from: owner.address, to: carrier.address }], {
          from: carrier.address,
          to: owner.address,
        }),
      ).toEqual({
        cycle: true,
        path: [carrier.address, owner.address, carrier.address],
      });
      const back = await relay(carrier, toSaulo, owner);
      const chain = [back, toSaulo, owner.link];
      const quest = QUESTS.Y;

      // the planner leaves a voice that comes back to its owner out: the owner votes it himself
      const planned = await plan(owner, quest, [
        { chain, owner: owner.address },
      ]);
      expect(planned.call).toBeNull();
      expect(planned.notCast.map((n) => n.reason)).toEqual(["own-voice"]);

      // the chain itself is valid: Max's DA redeems it as a delegated vote (window, cap, flag)
      const [before, budget] = await Promise.all([
        shares(owner.address, quest.entryA),
        balance(owner.votingAccount),
      ]);
      const hash = await redeemOk(
        owner,
        await forcedCall(owner, chain, quest),
        "B5 Max’s DA redeems the cycle (3 links)",
      );
      expect(await shares(owner.address, quest.entryA)).toBeGreaterThan(before);
      expect(await balance(owner.votingAccount)).toBe(budget - VOTE);
      // redeemed by the owner's own DA: the readers count it as his own vote, not a delegated one
      expect(await castOf(owner, hash)).toEqual({ kind: "own" });
      expect(await castsOn(quest, [owner])).toEqual([]);
      // it still spent the flags: Saulo can no longer vote Max's voice on this quest
      await expectRefused(
        carrier,
        owner,
        [toSaulo, owner.link],
        quest,
        "used",
        /^DelegationAlreadyUsed/,
      );
    });

    it("B6. one delegation on two quests: used once on each", async () => {
      const [owner, carrier] = [await setUp("B6 Max"), await setUp("B6 Saulo")];
      const chain = [await delegate(owner, carrier), owner.link];
      const hashes: Hex[] = [];
      for (const quest of [QUESTS.E2E, QUESTS.Z]) {
        const before = await shares(owner.address, quest.entryA);
        const { hash } = await voteCarried(
          carrier,
          quest,
          [{ chain, owner: owner.address }],
          `B6 Saulo votes Max on ${quest.id.slice(0, 10)}`,
        );
        expect(await shares(owner.address, quest.entryA)).toBeGreaterThan(
          before,
        );
        hashes.push(hash);
      }
      for (const [i, quest] of [QUESTS.E2E, QUESTS.Z].entries()) {
        expect(await castsOn(quest, [owner])).toEqual([
          [owner.address, carrier.address, hashes[i].toLowerCase()],
        ]);
        await expectRefused(
          carrier,
          owner,
          chain,
          quest,
          "used",
          /^DelegationAlreadyUsed/,
        );
      }
    });

    it("every redemption stayed within its fixed call gas", () => {
      expect(gasLines.length).toBeGreaterThan(0);
      for (const line of gasLines)
        expect(line.callUsed).toBeLessThanOrEqual(line.callLimit);
      if (GAS_REPORT) {
        writeFileSync(
          GAS_REPORT,
          JSON.stringify(
            gasLines,
            (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
            2,
          ),
        );
      }
    });
  },
);
