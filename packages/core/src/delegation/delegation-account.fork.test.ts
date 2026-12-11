import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
/**
 * Fork test: the delegation account's services end to end
 * (spec/plan/delegation-account.md, ADRs 0032-0047) on an anvil fork of
 * Intuition testnet 13579, against the deployed `QuestVoteEnforcer`
 * (`deployments/13579.json`), the real MultiVault, DelegationAccount,
 * EntryPoint, HybridDeleGator and MultiSigDeleGator. Every call is built by
 * the app's services; nothing here hand-builds calldata.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8572
 *   FORK_RPC_URL=http://127.0.0.1:8572 bunx vitest run delegation-account.fork
 *
 * FORK_GAS_REPORT=<path> writes the gas each user operation used against its
 * limits as JSON (ADRs 0045, 0046).
 *
 * The delegated votes run on the fork's clock as is: they need the E2E, Y and
 * Z quests' delegation windows open (start 2026-12-02, delegates until
 * 2026-12-10 23:59:59 UTC, read from 13579's indexer on 2026-12-08).
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import { writeFileSync } from "node:fs";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  http,
  isAddressEqual,
  parseAbi,
  parseEther,
  recoverAddress,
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
import type { ScheduleCandidate } from "../quests/schedule";
import {
  buildAddSignerUserOp,
  buildSetupCall,
  createAndKeepManagerKey,
  planSetup,
  popupCount,
  readSetupState,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupContext,
  type SetupOptions,
  type SetupStepId,
} from "./account-setup";
import { activeManager } from "./active-manager";
import { planDelegateVote, type CarriedChain } from "./delegate-vote";
import { readRedemptions, signalCast } from "./delegated-votes";
import {
  buildDeployManagerCall,
  deriveDelegationAccount,
  readManagerState,
  type DelegationAccount,
} from "./delegation-account";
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
  loadPendingManagerKey,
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
  planKeyReplacement,
  planResign,
  prepareNewKey,
  recoverKey,
  runResign,
} from "./manager-recovery";
import { castOwnVote, planOwnVote } from "./own-vote";
import {
  readEntryWitness,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { redeemThroughManager } from "./redemption";
import { isDisabled, revokeDelegation, revokeManagerLink } from "./revocation";
import type { SignedDelegation } from "./signing";
import {
  buildUserOp,
  keySubmitter,
  signUserOpWithWallet,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";
import { buildVotesCall, type RedeemCall } from "./vote";
import { deriveVotingAccount, type WalletCall } from "./voting-account";

const RPC = process.env.FORK_RPC_URL;
const GAS_REPORT = process.env.FORK_GAS_REPORT;
const CHAIN = intuitionTestnet.id;
/** Explicit gas for the wallets' own transactions: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

/** The setup's amounts, typed by the user in the app (spec "Setup"); any positive values do here. */
const AMOUNTS = { budget: parseEther("5"), float: parseEther("1") };
const LINK_CAP = parseEther("2");
const DELEGATION_CAP = parseEther("1");
const RELAY_CAP = parseEther("0.5");
const VOTE = parseEther("0.2");
const SLIPPAGE_BPS = 100n;

/**
 * Quests of the collection with an open delegation window and their entries'
 * `(entry, best of, quest)` term ids, from 13579's indexer on 2026-12-08; the
 * schedule atoms are held by the enforcer's admin 0x0478…0F74.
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
  Z: {
    id: "0x48247e7c4eafb4eb6ca416bd17d2545ab93a8fcf7935f1d45fb63f15d2e038c8",
    entryA:
      "0x04d88a24d45df038b759747c5e0e7864b567d28ee4d122936a85e4d25b44f165",
  },
} as const satisfies Record<string, { id: Hex; entryA: Hex }>;
const SCHEDULE_ADMIN: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const STARTS_ON = "1796169600";
const ENDS_ON = "1797033599";

/** The four combinations of ADR 0045's popup savers, the plan's order first. */
const COMBINATIONS: SetupOptions[] = [
  { floatFirst: false, deployByInitCode: false },
  { floatFirst: true, deployByInitCode: false },
  { floatFirst: false, deployByInitCode: true },
  { floatFirst: true, deployByInitCode: true },
];

type Wallet = ReturnType<
  typeof createWalletClient<
    ReturnType<typeof http>,
    typeof intuitionTestnet,
    PrivateKeyAccount
  >
>;

/** A user once set up: its wallet, browser key, DA and signed manager link. */
type Party = {
  address: Address;
  wallet: Wallet;
  votingAccount: Address;
  key: ManagerKey;
  manager: DelegationAccount;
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

type SetupRun = {
  options: SetupOptions;
  wallet: Address;
  steps: SetupStepId[];
  plannedPopups: number;
  popups: number;
  done: boolean;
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
const deleGatorDigestAbi = parseAbi([
  "function getPackedUserOperationTypedDataHash((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) op) view returns (bytes32)",
]);

const flatten = (frame: Frame): Frame[] => [
  frame,
  ...(frame.calls ?? []).flatMap(flatten),
];

describe.skipIf(!RPC)(
  "delegation account services on a 13579 fork",
  { timeout: 900_000 },
  () => {
    let client: PublicClient;
    let anvil: ReturnType<typeof createTestClient>;
    let config: QuestVoteEnforcerConfig;
    let deployBlock: bigint;
    let startBlock: bigint;
    let window: DelegationWindow & { kind: "scheduled" };
    let curveId: bigint;
    const transport = () => http(RPC);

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
    const setupRuns: SetupRun[] = [];
    /** Wallet-signed user operations that landed, by account implementation (ADR 0045, step 9). */
    const walletSigned: { MultiSigDeleGator: Hex[]; HybridDeleGator: Hex[] } = {
      MultiSigDeleGator: [],
      HybridDeleGator: [],
    };
    /** A, B, C: the users of the plan's order, the first combination. */
    const parties: Party[] = [];
    const [A, B, C] = [0, 1, 2].map((i) => () => parties[i]);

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

    /** The wallet as `handleOps` sender: one popup. */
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

    /**
     * What the user operation of `hash` used, from a `callTracer` trace: the
     * EntryPoint's `createSender` and `validateUserOp` frames against the
     * verification limit, the account's execution frame against the call limit.
     */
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
      expect(line.verificationUsed).toBeGreaterThan(0n);
      expect(line.callUsed).toBeGreaterThan(0n);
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

    /** Runs `planSetup`'s steps as the app does, counting the wallet popups. */
    const runSetup = async (
      wallet: Wallet,
      options: SetupOptions,
      label: string,
    ): Promise<{ run: SetupRun; party: Party | null }> => {
      const address = wallet.account.address;
      const plan = planSetup(
        await readSetupState(setupContext(), address),
        options,
      );
      if (plan.kind !== "steps")
        throw new Error(`Setup blocked: ${plan.reason}`);
      let popups = 0;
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
            popups++;
            break;
          }
          case "submit-add-signer": {
            const key = await loadManagerKey(CHAIN, address, keys);
            if (!key || !signedOp) throw new Error("Nothing signed to submit");
            if (step.signer === "wallet-tx") popups++;
            const result = await submitAddSigner({
              chainId: CHAIN,
              op: signedOp,
              submitter:
                step.signer === "key" ? keyOf(key) : walletSubmitter(wallet),
            });
            expect(result).toMatchObject({ ok: true });
            walletSigned.MultiSigDeleGator.push(result.hash);
            await recordGas(`addSigner ${label}`, result.hash);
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
            popups++;
            break;
          }
          case "forward-budget":
            throw new Error("ADR 0065’s savers are off in this suite");
          default:
            await send(
              wallet,
              await buildSetupCall(config, state, step.id, AMOUNTS),
            );
            popups++;
        }
      }
      const after = await readSetupState(setupContext(), address);
      const rest = planSetup(after, options);
      const done = rest.kind === "steps" && rest.steps.length === 0;
      const run: SetupRun = {
        options,
        wallet: address,
        steps: plan.steps.map((s) => s.id),
        plannedPopups: popupCount(plan.steps),
        popups,
        done,
      };
      setupRuns.push(run);
      const key = await loadManagerKey(CHAIN, address, keys);
      const [link] = published.get(address.toLowerCase()) ?? [];
      if (!done || !key || !link) return { run, party: null };
      return {
        run,
        party: {
          address,
          wallet,
          votingAccount: after.votingAccount,
          key,
          manager: after.manager,
          link,
        },
      };
    };

    const linkOf = async (party: Party): Promise<DelegateLink> => {
      const result = await delegateLinkOf(config, party.address, party.link);
      if (!result.ok) throw new Error(`Not a manager link: ${result.reason}`);
      return result.delegateLink;
    };

    const now = async () => (await client.getBlock()).timestamp;

    /** The delegate's vote for the voices it carries, as `planDelegateVote` builds it. */
    const planCarried = async (
      delegate: Party,
      questId: Hex,
      termId: Hex,
      carried: CarriedChain[],
    ) =>
      planDelegateVote(client, {
        config,
        wallet: delegate.address,
        slippageBps: SLIPPAGE_BPS,
        deposits: [{ termId, assets: VOTE }],
        questId,
        entryOf: await entryOf([termId]),
        window,
        now: await now(),
        carried,
      });

    /** The redemption the app would send for `chain` if the plan let it: to read the enforcer's own refusal. */
    const forcedCall = async (
      owner: Party,
      chain: SignedDelegation[],
      questId: Hex,
      termId: Hex,
    ): Promise<RedeemCall> =>
      buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain,
            wallet: owner.address,
            deposits: [{ termId, assets: VOTE, minShares: 0n }],
          },
        ],
        quest: {
          config,
          questId,
          entryOf: await entryOf([termId]),
          startsOn: window.startsOn,
          endsOn: window.endsOn,
        },
      });

    const castsOn = async (questId: Hex, termId: Hex) => {
      const events = await readDelegationEvents(client, {
        multivault: config.multivault,
        enforcer: config.enforcer,
        delegationManager: FRAMEWORK.delegationManager,
        questId,
        votingAccounts: [A().votingAccount],
        fromBlock: startBlock,
        toBlock: await client.getBlockNumber(),
      });
      return matchDelegatedCasts({
        delegationManager: FRAMEWORK.delegationManager,
        members: [{ address: A().address, votingAccount: A().votingAccount }],
        managers: await deriveManagers(
          CHAIN,
          parties.map((p) => p.address),
        ),
        questTermIds: [termId],
        ...events,
      });
    };

    let aToB: SignedDelegation;
    let bToC: SignedDelegation;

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
        questId: QUESTS.Y.id,
        candidates: {
          startsOn: candidate(STARTS_ON),
          endsOn: candidate(ENDS_ON),
        },
      });
      if (read.kind !== "scheduled")
        throw new Error("Quest Y is not scheduled on 13579");
      window = read;
    });

    it("1. setup: every ADR 0045 combination completes for three fresh wallets, with its popup count", async () => {
      for (const [i, options] of COMBINATIONS.entries()) {
        for (const name of ["A", "B", "C"]) {
          const { run, party } = await runSetup(
            await freshWallet(),
            options,
            `${name}${i}`,
          );
          expect(run.done).toBe(true);
          expect(run.popups).toBe(run.plannedPopups);
          if (i === 0 && party) parties.push(party);
        }
      }
      const popupsOf = (options: SetupOptions) =>
        new Set(
          setupRuns.filter((r) => r.options === options).map((r) => r.popups),
        );
      // the plan's order: VA deploy, approve, fund, DA deploy, sign addSigner, submit it, float, link
      expect([...popupsOf(COMBINATIONS[0])]).toEqual([8]);
      expect([...popupsOf(COMBINATIONS[1])]).toEqual([7]);
      expect([...popupsOf(COMBINATIONS[2])]).toEqual([7]);
      expect([...popupsOf(COMBINATIONS[3])]).toEqual([6]);
      expect(parties).toHaveLength(3);
      for (const party of parties) {
        const state = await readManagerState(client, {
          dm: party.manager.address,
          wallet: party.address,
          key: party.key.address,
        });
        expect(state).toEqual({
          deployed: true,
          walletIsSigner: true,
          keyIsSigner: true,
        });
        expect(party.manager.version).toBe(1);
      }
    });

    it("2. a wallet-signed manager link makes its DA active; a link signed by another key does not", async () => {
      const ctx = { config, client, links };
      for (const party of parties) {
        const active = await activeManager(ctx, party.address);
        expect(active.kind).toBe("linked");
        if (active.kind === "linked")
          expect(active.manager.address).toBe(party.manager.address);
      }
      const stranger = await freshWallet();
      const forged = await signManagerLink(
        stranger,
        await buildManagerLink({
          config,
          wallet: stranger.account.address,
          capPerQuest: LINK_CAP,
          manager: await deriveDelegationAccount(
            CHAIN,
            stranger.account.address,
          ),
        }),
        CHAIN,
      );
      // A's link body carrying the stranger's signature: only the wallet's own signature counts (ADR 0036)
      const tampered = { ...A().link, signature: forged.signature };
      const reader = { managerLinksOf: async () => [tampered] };
      expect(
        (await activeManager({ config, client, links: reader }, A().address))
          .kind,
      ).toBe("default");
    });

    it("3. the own vote lands on the wallet, paid by the budget, and reads as own", async () => {
      const a = A();
      const term = QUESTS.E2E.entryA;
      const [sharesBefore, budgetBefore] = await Promise.all([
        shares(a.address, term),
        client.getBalance({ address: a.votingAccount }),
      ]);
      const plan = await planOwnVote(
        { config, client, links, storage: keys },
        {
          wallet: a.address,
          questId: QUESTS.E2E.id,
          entryOf: await entryOf([term]),
          slippageBps: SLIPPAGE_BPS,
          entries: [{ termId: term, side: "for", amount: VOTE }],
        },
      );
      expect(plan.kind).toBe("manager");
      if (plan.kind !== "manager") return;
      const result = await castOwnVote(client, {
        chainId: CHAIN,
        plan,
        submitter: keySubmitter(plan.key, intuitionTestnet, transport()),
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.hash) throw new Error("No transaction sent");
      await recordGas("own vote (manager link alone)", result.hash);

      expect(await shares(a.address, term)).toBeGreaterThan(sharesBefore);
      expect(await client.getBalance({ address: a.votingAccount })).toBe(
        budgetBefore - VOTE,
      );
      expect(await shares(a.votingAccount, term)).toBe(0n);

      const redemptions = await readRedemptions(client, [result.hash]);
      const managers = await deriveManagers(
        CHAIN,
        parties.map((p) => p.address),
      );
      const cast = signalCast(
        {
          deposit: {
            sender_id: a.votingAccount,
            receiver_id: a.address,
            receiver: null,
          },
        },
        redemptions[result.hash.toLowerCase()],
        managers,
      );
      expect(cast).toEqual({ kind: "own" });
      expect(await castsOn(QUESTS.E2E.id, term)).toEqual([]);
    });

    it("4. A delegates to B, B relays to C: both vote A’s voice, and the resolution credits B and C", async () => {
      const [a, b, c] = [A(), B(), C()];
      aToB = await signDelegationWithKey(
        a.key,
        buildDelegation({
          config,
          managerLink: a.link,
          delegateManager: b.manager.address,
          delegateLink: await linkOf(b),
          domainId: config.collectionId,
          capPerQuest: DELEGATION_CAP,
        }),
        CHAIN,
      );
      bToC = await signDelegationWithKey(
        b.key,
        buildRelay({
          config,
          parent: aToB,
          carrierManager: b.manager.address,
          nextManager: c.manager.address,
          delegateLink: await linkOf(c),
          capPerQuest: RELAY_CAP,
        }),
        CHAIN,
      );

      const vote = async (
        delegate: Party,
        quest: { id: Hex; entryA: Hex },
        chain: SignedDelegation[],
        label: string,
      ) => {
        const before = await shares(a.address, quest.entryA);
        const plan = await planCarried(delegate, quest.id, quest.entryA, [
          { chain, owner: a.address },
        ]);
        expect(plan.notCast).toEqual([]);
        if (!plan.call) throw new Error("No call planned");
        const result = await redeemThroughManager(client, {
          chainId: CHAIN,
          call: plan.call,
          key: keyAccount(delegate.key),
          submitter: keyOf(delegate.key),
        });
        expect(result).toMatchObject({ ok: true });
        if (!result.hash) throw new Error("No transaction sent");
        await recordGas(label, result.hash);
        expect(await shares(a.address, quest.entryA)).toBeGreaterThan(before);
        expect(await shares(delegate.address, quest.entryA)).toBe(0n);
        return result.hash;
      };
      const bHash = await vote(
        b,
        QUESTS.Y,
        [aToB, a.link],
        "B votes A (2 links)",
      );
      await vote(
        c,
        QUESTS.Z,
        [bToC, aToB, a.link],
        "C votes A through B’s relay (3 links)",
      );

      const yCasts = await castsOn(QUESTS.Y.id, QUESTS.Y.entryA);
      expect(yCasts.map((x) => [x.member, x.delegate])).toEqual([
        [a.address, b.address],
      ]);
      const zCasts = await castsOn(QUESTS.Z.id, QUESTS.Z.entryA);
      expect(zCasts.map((x) => [x.member, x.delegate])).toEqual([
        [a.address, c.address],
      ]);

      const managers = await deriveManagers(
        CHAIN,
        parties.map((p) => p.address),
      );
      const cast = signalCast(
        {
          deposit: {
            sender_id: a.votingAccount,
            receiver_id: a.address,
            receiver: null,
          },
        },
        (await readRedemptions(client, [bHash]))[bHash.toLowerCase()],
        managers,
      );
      expect(cast).toEqual({ kind: "delegated", delegate: b.address });
    });

    it("5. B revokes its relay: C’s vote is refused; B disables its manager link: A’s delegation to B stops (ADR 0039)", async () => {
      const [a, b, c] = [A(), B(), C()];
      const quest = QUESTS.E2E;
      const revoked = await revokeDelegation(client, {
        chainId: CHAIN,
        manager: b.manager.address,
        delegation: bToC,
        key: keyAccount(b.key),
        submitter: keyOf(b.key),
      });
      expect(revoked).toMatchObject({ ok: true });
      if (!("hash" in revoked)) throw new Error("No transaction sent");
      await recordGas("B revokes its relay", revoked.hash);
      expect(await isDisabled(client, getDelegationHashOffchain(bToC))).toBe(
        true,
      );

      const cPlan = await planCarried(c, quest.id, quest.entryA, [
        { chain: [bToC, aToB, a.link], owner: a.address },
      ]);
      expect(cPlan.call).toBeNull();
      expect(cPlan.notCast.map((n) => n.reason)).toEqual(["revoked"]);
      const before = await shares(a.address, quest.entryA);
      const cTry = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: await forcedCall(a, [bToC, aToB, a.link], quest.id, quest.entryA),
        key: keyAccount(c.key),
        submitter: keyOf(c.key),
      });
      expect(cTry).toMatchObject({
        ok: false,
        reason: "CannotUseADisabledDelegation",
        hash: null,
      });

      const unlinked = await revokeManagerLink(client, {
        chainId: CHAIN,
        link: b.link,
        wallet: b.wallet,
        submitter: keyOf(b.key),
      });
      expect(unlinked).toMatchObject({ ok: true });
      if (!("hash" in unlinked)) throw new Error("No transaction sent");
      walletSigned.HybridDeleGator.push(unlinked.hash);
      await recordGas(
        "B disables its manager link (wallet-signed, HybridDeleGator)",
        unlinked.hash,
      );
      expect(
        (await activeManager({ config, client, links }, b.address)).kind,
      ).toBe("default");

      const bPlan = await planCarried(b, quest.id, quest.entryA, [
        { chain: [aToB, a.link], owner: a.address },
      ]);
      expect(bPlan.notCast.map((n) => n.reason)).toEqual(["revoked"]);
      const bTry = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: await forcedCall(a, [aToB, a.link], quest.id, quest.entryA),
        key: keyAccount(b.key),
        submitter: keyOf(b.key),
      });
      expect(bTry).toMatchObject({
        ok: false,
        reason: `DelegateLinkDisabled(${await linkOf(b)})`,
        hash: null,
      });
      expect(await shares(a.address, quest.entryA)).toBe(before);
    });

    it("6. a lost key: the wallet swaps it in one batch removing two keys, old signatures void, the new key re-signs with the same hash", async () => {
      // D delegates to E, E relays to F: fresh users, so the use flags of steps 4 and 7 stay apart
      const setUp = async (name: string) => {
        const { party } = await runSetup(
          await freshWallet(),
          COMBINATIONS[0],
          name,
        );
        if (!party) throw new Error(`Setup of ${name} did not complete`);
        return party;
      };
      const [d, e, f] = [await setUp("D"), await setUp("E"), await setUp("F")];
      const dToE = await signDelegationWithKey(
        d.key,
        buildDelegation({
          config,
          managerLink: d.link,
          delegateManager: e.manager.address,
          delegateLink: await linkOf(e),
          domainId: config.collectionId,
          capPerQuest: DELEGATION_CAP,
        }),
        CHAIN,
      );
      const eToF = await signDelegationWithKey(
        e.key,
        buildRelay({
          config,
          parent: dToE,
          carrierManager: e.manager.address,
          nextManager: f.manager.address,
          delegateLink: await linkOf(f),
        }),
        CHAIN,
      );

      // two other devices' keys on D's DA, each added by a wallet-signed addSigner
      const others = [createManagerKey(), createManagerKey()];
      for (const other of others) {
        const op = await buildAddSignerUserOp(client, {
          chainId: CHAIN,
          manager: d.manager,
          key: other.address,
          withInitCode: false,
        });
        const added = await submitAddSigner({
          chainId: CHAIN,
          op: await signAddSignerUserOp(d.wallet, op, CHAIN),
          submitter: keyOf(d.key),
        });
        expect(added).toMatchObject({ ok: true });
      }

      // the browser storage is cleared: the old key is lost
      await deleteManagerKey(CHAIN, d.address, keys);
      const recoveryCtx = { config, client, keys, links };
      const state = await detectRecovery(recoveryCtx, d.address);
      expect(state.kind).toBe("no-key");
      if (state.kind !== "no-key") return;
      const listed = await listManagerKeys(client, d.manager, {
        fromBlock: startBlock,
      });
      expect(listed.map((k) => k.address).sort()).toEqual(
        [d.key.address, ...others.map((k) => k.address)].sort(),
      );
      expect(listed.every((k) => k.addedAt !== null && !k.thisDevice)).toBe(
        true,
      );

      const newKey = await prepareNewKey(CHAIN, d.address, keys);
      await send(d.wallet, { to: newKey.address, value: AMOUNTS.float });
      const remove = [d.key.address, others[0].address];
      expect(planKeyReplacement(state, newKey.address, remove).kind).toBe(
        "replace-and-remove",
      );
      const recovered = await recoverKey({
        ctx: recoveryCtx,
        client,
        wallet: d.wallet,
        state,
        newKey,
        remove,
        submitter: keyOf(newKey),
      });
      expect(recovered).toMatchObject({ ok: true });
      if (!recovered.ok) return;
      walletSigned.MultiSigDeleGator.push(recovered.hash);
      const gas = await recordGas(
        "key replacement: replaceSigner + 1 removeSigner batch",
        recovered.hash,
      );
      // the first change has 300k, each further removal 100k (manager-recovery.ts)
      expect(gas.callLimit).toBe(400_000n);

      expect((await loadManagerKey(CHAIN, d.address, keys))?.address).toBe(
        newKey.address,
      );
      expect(await loadPendingManagerKey(CHAIN, d.address, keys)).toBeNull();
      const after = await listManagerKeys(client, d.manager, {
        thisDeviceKey: newKey.address,
      });
      expect(after.map((k) => [k.address, k.thisDevice])).toEqual(
        expect.arrayContaining([
          [others[1].address, false],
          [newKey.address, true],
        ]),
      );
      expect(after).toHaveLength(2);
      expect((await detectRecovery(recoveryCtx, d.address)).kind).toBe(
        "healthy",
      );

      // the old key's signature is void: F's relayed vote through it is refused
      const quest = QUESTS.Y;
      const before = await shares(d.address, quest.entryA);
      const refused = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: await forcedCall(d, [eToF, dToE, d.link], quest.id, quest.entryA),
        key: keyAccount(f.key),
        submitter: keyOf(f.key),
      });
      expect(refused).toMatchObject({
        ok: false,
        reason: "InvalidERC1271Signature",
        hash: null,
      });

      // the new key re-signs the same delegation: same hash, so E's relay below it still holds
      const plan = await planResign(
        { config, client },
        { manager: d.manager.address, signed: [dToE] },
      );
      expect(plan.skipped).toEqual([]);
      const [resigned] = await runResign(newKey, CHAIN, plan);
      expect(getDelegationHashOffchain(resigned)).toBe(
        getDelegationHashOffchain(dToE),
      );
      expect(resigned.signature).not.toBe(dToE.signature);
      expect(
        (
          await planResign(
            { config, client },
            { manager: d.manager.address, signed: [resigned] },
          )
        ).skipped.map((x) => x.reason),
      ).toEqual(["still-valid"]);

      const vote = await planCarried(f, quest.id, quest.entryA, [
        { chain: [eToF, resigned, d.link], owner: d.address },
      ]);
      expect(vote.notCast).toEqual([]);
      if (!vote.call) throw new Error("No call planned");
      const result = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: vote.call,
        key: keyAccount(f.key),
        submitter: keyOf(f.key),
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.hash) throw new Error("No transaction sent");
      await recordGas(
        "F votes D through E’s relay below the re-signed delegation",
        result.hash,
      );
      expect(await shares(d.address, quest.entryA)).toBeGreaterThan(before);
    });

    it("7. B moves to DA v2: A’s follow revokes the old delegation and re-signs it to v2, which votes", async () => {
      const [a, b] = [A(), B()];
      const v2 = await deriveDelegationAccount(CHAIN, b.address, 2);
      await send(b.wallet, buildDeployManagerCall(v2));
      const addSigner = await signAddSignerUserOp(
        b.wallet,
        await buildAddSignerUserOp(client, {
          chainId: CHAIN,
          manager: v2,
          key: b.key.address,
          withInitCode: false,
        }),
        CHAIN,
      );
      const added = await submitAddSigner({
        chainId: CHAIN,
        op: addSigner,
        submitter: keyOf(b.key),
      });
      expect(added).toMatchObject({ ok: true });
      walletSigned.MultiSigDeleGator.push(added.hash);
      await recordGas("addSigner on B’s DA v2", added.hash);
      const linkV2 = await signManagerLink(
        b.wallet,
        await buildManagerLink({
          config,
          wallet: b.address,
          capPerQuest: LINK_CAP,
          manager: v2,
        }),
        CHAIN,
      );
      publish(b.address, linkV2);
      const active = await activeManager({ config, client, links }, b.address);
      expect(active.kind === "linked" && active.manager.version).toBe(2);

      const ctx = { config, client, links, managerLink: a.link };
      const plan = await planFollow(ctx, [
        { delegation: aToB, delegateWallet: b.address },
      ]);
      expect(plan.map((p) => p.kind)).toEqual(["follow"]);
      const [outcome] = await runFollow(ctx, plan, {
        key: a.key,
        submitter: keyOf(a.key),
        enabled: true,
      });
      if (outcome.kind !== "followed")
        throw new Error(`Follow did not run: ${outcome.kind}`);
      await recordGas(
        "A’s follow revokes its delegation to B v1",
        outcome.revokeHash,
      );
      expect(await isDisabled(client, getDelegationHashOffchain(aToB))).toBe(
        true,
      );
      expect(outcome.signed.delegate).toBe(v2.address);

      const quest = QUESTS.E2E;
      const before = await shares(a.address, quest.entryA);
      const bV2 = { ...b, manager: v2, link: linkV2 };
      const vote = await planCarried(bV2, quest.id, quest.entryA, [
        { chain: [outcome.signed, a.link], owner: a.address },
      ]);
      expect(vote.notCast).toEqual([]);
      if (!vote.call) throw new Error("No call planned");
      expect(vote.call.redeemer).toBe(v2.address);
      const result = await redeemThroughManager(client, {
        chainId: CHAIN,
        call: vote.call,
        key: keyAccount(b.key),
        submitter: keyOf(b.key),
      });
      expect(result).toMatchObject({ ok: true });
      if (!result.hash) throw new Error("No transaction sent");
      await recordGas("B v2 votes A (followed delegation)", result.hash);
      expect(await shares(a.address, quest.entryA)).toBeGreaterThan(before);
      const casts = await castsOn(quest.id, quest.entryA);
      expect(casts.map((x) => [x.member, x.delegate])).toEqual([
        [a.address, b.address],
      ]);
    });

    it("8. every user operation stayed within its fixed gas limits", () => {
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
        writeFileSync(GAS_REPORT, json({ setupRuns, gasLines, walletSigned }));
      }
    });

    it("9. the wallet-signed digest is the one each DeleGator verifies, and such operations landed on both", async () => {
      expect(walletSigned.MultiSigDeleGator.length).toBeGreaterThan(0);
      expect(walletSigned.HybridDeleGator.length).toBeGreaterThan(0);
      const a = A();
      const accounts = [
        {
          sender: a.manager.address,
          accountName: "MultiSigDeleGator" as const,
        },
        {
          sender: (await deriveVotingAccount(CHAIN, a.address)).address,
          accountName: "HybridDeleGator" as const,
        },
      ];
      for (const { sender, accountName } of accounts) {
        const op = await buildUserOp(client, {
          chainId: CHAIN,
          sender,
          callData: "0x",
          callGasLimit: 100_000n,
        });
        const signed = await signUserOpWithWallet(a.wallet, op, {
          chainId: CHAIN,
          accountName,
        });
        const digest = await client.readContract({
          address: sender,
          abi: deleGatorDigestAbi,
          functionName: "getPackedUserOperationTypedDataHash",
          args: [signed],
        });
        expect(
          await recoverAddress({ hash: digest, signature: signed.signature }),
        ).toBe(a.address);
      }
    });
  },
);
