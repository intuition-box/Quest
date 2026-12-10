import {
  encodeSingleExecution,
  getDelegationHashOffchain,
} from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
/**
 * Fork scenarios C1-C9 of spec/plan/delegation-manager-scenarios.md: the
 * rules `QuestVoteEnforcer` holds a delegated vote to (the use flag, the cap,
 * the domain, the window, the expiry, the budget, the counter stake, deposits
 * only), run through the step 4 services on an anvil fork of Intuition
 * testnet 13579 against the deployed enforcer (`deployments/13579.json`).
 * Max delegates to Saulo, Saulo relays to Zet, as in the playground's story.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8574
 *   FORK_RPC_URL=http://127.0.0.1:8574 bunx vitest run scenarios-rules.fork
 *
 * The clock is pinned: the suite sets the fork's time (`anvil_setTime`, which
 * may move it back) inside the E2E, Y and Z quests' delegation window, and
 * moves it for the window and expiry scenarios, so it does not depend on
 * today's date. FORK_GAS_REPORT=<path> writes the gas of each vote as JSON.
 *
 * Every call is built by the services. C3 and C9 also send what the services
 * refuse to build (a vote above the cap, a withdrawal): those executions are
 * rewritten by hand, said so where it happens, to read the enforcer's own
 * refusal. Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import { writeFileSync } from "node:fs";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  hexToBigInt,
  http,
  parseAbi,
  parseEther,
  slice,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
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
} from "./account-setup";
import {
  planDelegateVote,
  type CarriedChain,
  type DelegateVote,
  type SplitLine,
} from "./delegate-vote";
import { readRedemptions, signalCast } from "./delegated-votes";
import type { DelegationManager } from "./delegation-manager";
import {
  readDelegationWindow,
  type DelegationWindow,
} from "./delegation-window";
import { buildDelegation, buildRelay } from "./delegations";
import { loadQuestVoteEnforcer } from "./deployments";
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
} from "./manager-link";
import { castOwnVote, planOwnVote, type OwnVoteEntry } from "./own-vote";
import {
  encodeLinkedTerms,
  readEntryWitness,
  readUsedFlags,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { redeemThroughManager, type RedemptionResult } from "./redemption";
import { BUDGET_SHORT_MESSAGE } from "./revert-messages";
import type { SignedDelegation } from "./signing";
import { keySubmitter } from "./user-operation";
import { buildVotesCall, type RedeemCall } from "./vote";

const RPC = process.env.FORK_RPC_URL;
const GAS_REPORT = process.env.FORK_GAS_REPORT;
const CHAIN = intuitionTestnet.id;
/** Explicit gas for the wallets' own transactions: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

/** The setup's amounts, typed by the user in the app (spec "Setup"); any positive values do here. */
const AMOUNTS = { budget: parseEther("5"), float: parseEther("1") };
const LINK_CAP = parseEther("2");
const DELEGATION_CAP = parseEther("1");
const CAP = parseEther("0.5");
const RELAY_CAP = parseEther("0.3");
const VOTE = parseEther("0.2");
const SLIPPAGE_BPS = 100n;

/**
 * Quests of the collection and their entries' `(entry, best of, quest)` term
 * ids, from 13579's indexer on 2026-12-08. All three are scheduled from
 * `STARTS_ON` to `ENDS_ON` by the enforcer's admin 0x0478…0F74: delegates
 * vote from 2026-12-05 00:00:00 to 2026-12-10 23:59:59 UTC.
 */
const QUESTS = {
  E2E: {
    id: "0x5a3b92868c5fe6b2fb5153022ed0977cd59b80a905158042864806cccb512322",
    entryA:
      "0x36098f5a2fc0e42d353e1ee5dedd3d39c34a2be4caba131ab6808e8742a3ce3b",
    entryB:
      "0xde10b63e7ff1899680129c7688d6bba0a4b4dcdc26688cd3841e910a486c047f",
  },
  Y: {
    id: "0xa8254390aa3dd7e68fd38a5e192872f6a490ed6c8adcdaf87444663da851e6d3",
    entryA:
      "0xb7f115a6884907d080f56d100541debec1577846dbddd6fa61c69cf8172395e9",
    entryB:
      "0xd8240a5e5a56996993186f96c024d5a030a0a78310514db045e0eb97d32eb059",
  },
  Z: {
    id: "0x48247e7c4eafb4eb6ca416bd17d2545ab93a8fcf7935f1d45fb63f15d2e038c8",
    entryA:
      "0x04d88a24d45df038b759747c5e0e7864b567d28ee4d122936a85e4d25b44f165",
    entryB:
      "0x33d593d7acc12af9cc8776fd8b589009d40d98b421fc242b7cd7e1fe87330a8a",
  },
} as const satisfies Record<string, Quest>;
const SCHEDULE_ADMIN: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const STARTS_ON = "1796169600";
const ENDS_ON = "1797033599";
/** 2026-12-08 12:00:00 UTC: inside the three quests' delegation window. */
const CLOCK = 1796731200n;

type Quest = { id: Hex; entryA: Hex; entryB: Hex };
type Wallet = ReturnType<
  typeof createWalletClient<
    ReturnType<typeof http>,
    typeof intuitionTestnet,
    PrivateKeyAccount
  >
>;

/** A user once set up: its wallet, browser key, DM and signed manager link. */
type Party = {
  address: Address;
  wallet: Wallet;
  votingAccount: Address;
  key: ManagerKey;
  manager: DelegationManager;
  link: SignedDelegation;
};

const delegationManagerAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

describe.skipIf(!RPC)(
  "delegation manager scenarios C: the enforcer’s rules, on a 13579 fork",
  { timeout: 900_000 },
  () => {
    let client: PublicClient;
    let anvil: ReturnType<typeof createTestClient>;
    let config: QuestVoteEnforcerConfig;
    let deployBlock: bigint;
    let curveId: bigint;
    let window: DelegationWindow & { kind: "scheduled" };
    let max: Party;
    let saulo: Party;
    let zet: Party;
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
    const gasLines: { scenario: string; gasUsed: bigint; chains: number }[] =
      [];

    const keyOf = (key: ManagerKey) =>
      keySubmitter(keyAccount(key), intuitionTestnet, transport());
    const now = async () => (await client.getBlock()).timestamp;

    /** Mines a block at `timestamp`, earlier than the last one or not, and has the next block keep it. */
    const at = async (timestamp: bigint) => {
      // anvil_setTime, unlike evm_setNextBlockTimestamp, may move the clock back; viem has no action for it
      const response = await fetch(RPC ?? "", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "anvil_setTime",
          params: [Number(timestamp)],
        }),
      });
      expect(response.ok).toBe(true);
      await anvil.setNextBlockTimestamp({ timestamp });
      await anvil.mine({ blocks: 1 });
      await anvil.setNextBlockTimestamp({ timestamp });
    };

    const shares = (who: Address, term: Hex) =>
      client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getShares",
        args: [who, term, curveId],
      });
    const counterOf = (term: Hex) =>
      client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getCounterIdFromTripleId",
        args: [term],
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

    /** Runs `planSetup`'s steps with ADR 0056's savers; ADR 0065's key steps are not driven by this suite. */
    const setUp = async (): Promise<Party> => {
      const account = privateKeyToAccount(generatePrivateKey());
      await anvil.setBalance({
        address: account.address,
        value: parseEther("100"),
      });
      const wallet = createWalletClient({
        chain: intuitionTestnet,
        transport: transport(),
        account,
      });
      const address = account.address;
      const ctx: SetupContext = {
        config,
        client,
        keys,
        links,
        fromBlock: deployBlock,
      };
      const plan = planSetup(await readSetupState(ctx, address), {
        floatFirst: true,
        deployByInitCode: true,
      });
      if (plan.kind !== "steps")
        throw new Error(`Setup blocked: ${plan.reason}`);
      let signedOp: Awaited<ReturnType<typeof signAddSignerUserOp>> | null =
        null;
      for (const step of plan.steps) {
        const state = await readSetupState(ctx, address);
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
              submitter: keyOf(key),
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
            published.set(address.toLowerCase(), [
              await signManagerLink(wallet, link, CHAIN),
            ]);
            break;
          }
          case "forward-budget":
            throw new Error("ADR 0065’s savers are off in this suite");
          default: {
            const call = await buildSetupCall(config, state, step.id, AMOUNTS);
            const hash = await wallet.sendTransaction({
              to: call.to,
              data: call.data,
              value: call.value,
              gas: GAS,
            });
            expect(
              (await client.waitForTransactionReceipt({ hash })).status,
            ).toBe("success");
          }
        }
      }
      const after = await readSetupState(ctx, address);
      const key = await loadManagerKey(CHAIN, address, keys);
      const [link] = published.get(address.toLowerCase()) ?? [];
      if (!key || !link) throw new Error("Setup did not complete");
      return {
        address,
        wallet,
        votingAccount: after.votingAccount,
        key,
        manager: after.manager,
        link,
      };
    };

    /** The owner's DM delegates to the delegate's DM. */
    const delegate = async (
      owner: Party,
      to: Party,
      opts: { domainId?: Hex; capPerQuest?: bigint; expiresAt?: bigint } = {},
    ): Promise<SignedDelegation> => {
      const delegateLink = await delegateLinkOf(config, to.address, to.link);
      if (!delegateLink.ok)
        throw new Error(`Not a manager link: ${delegateLink.reason}`);
      return signDelegationWithKey(
        owner.key,
        buildDelegation({
          config,
          managerLink: owner.link,
          delegateManager: to.manager.address,
          delegateLink: delegateLink.delegateLink,
          domainId: opts.domainId ?? config.collectionId,
          capPerQuest: opts.capPerQuest ?? DELEGATION_CAP,
          expiresAt: opts.expiresAt,
        }),
        CHAIN,
      );
    };

    /** The carrier's DM relays the voice `parent` gives it to the next delegate's DM. */
    const relay = async (
      parent: SignedDelegation,
      carrier: Party,
      next: Party,
      opts: { domainId?: Hex; capPerQuest?: bigint } = {},
    ): Promise<SignedDelegation> => {
      const delegateLink = await delegateLinkOf(
        config,
        next.address,
        next.link,
      );
      if (!delegateLink.ok)
        throw new Error(`Not a manager link: ${delegateLink.reason}`);
      return signDelegationWithKey(
        carrier.key,
        buildRelay({
          config,
          parent,
          carrierManager: carrier.manager.address,
          nextManager: next.manager.address,
          delegateLink: delegateLink.delegateLink,
          ...opts,
        }),
        CHAIN,
      );
    };

    /** The delegate's vote for one carried voice, as `planDelegateVote` plans it. */
    const plan = async (
      carrier: Party,
      quest: Quest,
      chain: SignedDelegation[],
      split: SplitLine[],
    ): Promise<DelegateVote> => {
      const carried: CarriedChain[] = [{ chain, owner: max.address }];
      return planDelegateVote(client, {
        config,
        wallet: carrier.address,
        slippageBps: SLIPPAGE_BPS,
        deposits: split,
        questId: quest.id,
        entryOf: await entryOf(split.map((l) => l.termId)),
        window,
        now: await now(),
        carried,
      });
    };

    const redeem = (
      carrier: Party,
      call: RedeemCall,
    ): Promise<RedemptionResult> =>
      redeemThroughManager(client, {
        chainId: CHAIN,
        call,
        key: keyAccount(carrier.key),
        submitter: keyOf(carrier.key),
      });

    /** Plans and sends the carrier's vote; expects it to land on Max's wallet. */
    const cast = async (
      scenario: string,
      carrier: Party,
      quest: Quest,
      chain: SignedDelegation[],
      split: SplitLine[],
    ) => {
      const vote = await plan(carrier, quest, chain, split);
      expect(vote.notCast).toEqual([]);
      if (!vote.call) throw new Error("No call planned");
      const before = await Promise.all(
        split.map((l) => shares(max.address, l.termId)),
      );
      const result = await redeem(carrier, vote.call);
      expect(result).toMatchObject({ ok: true });
      if (!result.hash) throw new Error("No transaction sent");
      const receipt = await client.getTransactionReceipt({ hash: result.hash });
      gasLines.push({ scenario, gasUsed: receipt.gasUsed, chains: 1 });
      for (const [i, line] of split.entries())
        expect(await shares(max.address, line.termId)).toBeGreaterThan(
          before[i],
        );
      expect(
        await Promise.all(split.map((l) => shares(carrier.address, l.termId))),
      ).toEqual(split.map(() => 0n));
      return { vote, hash: result.hash, receipt };
    };

    /** The redemption the app would send for `chain` if the planner let it: to read the enforcer's own refusal. */
    const forcedCall = async (
      quest: Quest,
      chain: SignedDelegation[],
      termId: Hex,
      assets = VOTE,
    ): Promise<RedeemCall> =>
      buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain,
            wallet: max.address,
            deposits: [{ termId, assets, minShares: 0n }],
          },
        ],
        quest: {
          config,
          questId: quest.id,
          entryOf: await entryOf([termId]),
          startsOn: window.startsOn,
          endsOn: window.endsOn,
        },
      });

    /**
     * Hand-built, on purpose: `call` with its one execution replaced. The
     * services never build an execution above a chain's cap or a withdrawal;
     * the permission contexts (chains, signatures, args) stay the services'.
     */
    const withExecution = (
      call: RedeemCall,
      rewrite: (target: Address, value: bigint, callData: Hex) => Hex,
    ): RedeemCall => {
      const { args } = decodeFunctionData({
        abi: delegationManagerAbi,
        data: call.data,
      });
      const [contexts, modes, [execution]] = args;
      // ExecutionLib.encodeSingle: target (20 bytes), value (32), callData
      const forged = rewrite(
        slice(execution, 0, 20),
        hexToBigInt(slice(execution, 20, 52)),
        slice(execution, 52),
      );
      return {
        ...call,
        data: encodeFunctionData({
          abi: delegationManagerAbi,
          functionName: "redeemDelegations",
          args: [contexts, modes, [forged]],
        }),
      };
    };

    const hashOf = (delegation: SignedDelegation) =>
      getDelegationHashOffchain(delegation);
    const ownEntries = (entries: OwnVoteEntry[], quest: Quest) =>
      entryOf(entries.map((e) => e.termId)).then((entry) => ({
        wallet: max.address,
        questId: quest.id,
        entryOf: entry,
        slippageBps: SLIPPAGE_BPS,
        entries,
      }));

    /** Max's own vote through his DM, expected to land. */
    const ownVote = async (quest: Quest, entries: OwnVoteEntry[]) => {
      const own = await planOwnVote(
        { config, client, links, storage: keys },
        await ownEntries(entries, quest),
      );
      if (own.kind !== "manager")
        throw new Error(`Own vote not through the DM: ${own.kind}`);
      const before = await shares(max.address, entries[0].termId);
      const result = await castOwnVote(client, {
        chainId: CHAIN,
        plan: own,
        submitter: keyOf(max.key),
      });
      expect(result).toMatchObject({ ok: true });
      expect(await shares(max.address, entries[0].termId)).toBeGreaterThan(
        before,
      );
      return result;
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
      await at(CLOCK);
      const deployment = loadQuestVoteEnforcer(
        CHAIN,
        INTUITION_NETWORKS.testnet.multivault,
      );
      if (deployment.kind !== "deployed")
        throw new Error(`No QuestVoteEnforcer on 13579: ${deployment.kind}`);
      config = deployment.config;
      deployBlock = deployment.deployBlock;
      ({ defaultCurveId: curveId } = await client.readContract({
        address: config.multivault,
        abi: multivaultV2Abi,
        functionName: "getBondingCurveConfig",
      }));
      const candidate = (timestamp: string): ScheduleCandidate[] => [
        { timestamp, admin: SCHEDULE_ADMIN, seconds: Number(timestamp) },
      ];
      for (const quest of Object.values(QUESTS)) {
        const read = await readDelegationWindow(client, {
          config,
          questId: quest.id,
          candidates: {
            startsOn: candidate(STARTS_ON),
            endsOn: candidate(ENDS_ON),
          },
        });
        if (read.kind !== "scheduled")
          throw new Error(`Quest ${quest.id} is not scheduled on 13579`);
        window = read;
      }
      max = await setUp();
      saulo = await setUp();
      zet = await setUp();
    }, 600_000);

    it("C1. the same delegation voted twice on one quest: the second is refused by the use flag", async () => {
      const quest = QUESTS.E2E;
      const maxToSaulo = await delegate(max, saulo);
      const { hash } = await cast(
        "C1 Saulo votes Max (2 links)",
        saulo,
        quest,
        [maxToSaulo, max.link],
        [{ termId: quest.entryA, assets: VOTE }],
      );
      expect(
        await readUsedFlags(client, {
          config,
          questId: quest.id,
          hashes: [hashOf(maxToSaulo)],
        }),
      ).toEqual({ [hashOf(maxToSaulo)]: true });
      const managers = await deriveManagers(CHAIN, [
        max.address,
        saulo.address,
        zet.address,
      ]);
      const signal = signalCast(
        {
          deposit: {
            sender_id: max.votingAccount,
            receiver_id: max.address,
            receiver: null,
          },
        },
        (await readRedemptions(client, [hash]))[hash.toLowerCase()],
        managers,
      );
      expect(signal).toEqual({ kind: "delegated", delegate: saulo.address });

      const again = await plan(
        saulo,
        quest,
        [maxToSaulo, max.link],
        [{ termId: quest.entryA, assets: VOTE }],
      );
      expect(again.call).toBeNull();
      expect(again.notCast.map((n) => n.reason)).toEqual(["used"]);
      const before = await shares(max.address, quest.entryA);
      const refused = await redeem(
        saulo,
        await forcedCall(quest, [maxToSaulo, max.link], quest.entryA),
      );
      expect(refused).toMatchObject({
        ok: false,
        reason: `DelegationAlreadyUsed(${hashOf(maxToSaulo)}, ${quest.id})`,
        message: "This delegation was already used on this quest.",
        hash: null,
      });
      expect(await shares(max.address, quest.entryA)).toBe(before);
    });

    it("C2. race: Saulo votes Max’s voice, then Zet through Saulo’s relay on the same quest is refused", async () => {
      const quest = QUESTS.Y;
      const maxToSaulo = await delegate(max, saulo);
      const sauloToZet = await relay(maxToSaulo, saulo, zet);
      await cast(
        "C2 Saulo votes Max (2 links)",
        saulo,
        quest,
        [maxToSaulo, max.link],
        [{ termId: quest.entryA, assets: VOTE }],
      );

      const chain = [sauloToZet, maxToSaulo, max.link];
      const zetPlan = await plan(zet, quest, chain, [
        { termId: quest.entryA, assets: VOTE },
      ]);
      expect(zetPlan.call).toBeNull();
      expect(zetPlan.notCast.map((n) => n.reason)).toEqual(["used"]);
      // the relay itself is unused: the flag that refuses is the first DM-signed link's, Max → Saulo
      const flags = await readUsedFlags(client, {
        config,
        questId: quest.id,
        hashes: [hashOf(sauloToZet), hashOf(maxToSaulo)],
      });
      expect(flags).toEqual({
        [hashOf(sauloToZet)]: false,
        [hashOf(maxToSaulo)]: true,
      });
      const refused = await redeem(
        zet,
        await forcedCall(quest, chain, quest.entryA),
      );
      expect(refused).toMatchObject({
        ok: false,
        reason: `DelegationAlreadyUsed(${hashOf(maxToSaulo)}, ${quest.id})`,
        hash: null,
      });
    });

    /** Hand-built on purpose: the execution `withExecution` rewrites, one wei above what it sent. */
    const aboveBy = (termId: Hex) => (target: Address, value: bigint) =>
      encodeSingleExecution({
        target,
        value: value + 1n,
        callData: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "depositBatch",
          args: [max.address, [termId], [curveId], [value + 1n], [0n]],
        }),
      });

    it("C3. cap: above the cap refused, exactly at the cap passes, a relay’s lower cap holds", async () => {
      const maxToSaulo = await delegate(max, saulo, { capPerQuest: CAP });
      const chain = [maxToSaulo, max.link];

      // above: the planner scales the split down to the cap; the services refuse to build more
      const scaled = await plan(saulo, QUESTS.Y, chain, [
        { termId: QUESTS.Y.entryA, assets: CAP + parseEther("0.1") },
      ]);
      expect(
        scaled.casts.map((c) => [c.scaled, c.cap, c.deposits[0].assets]),
      ).toEqual([[true, CAP, CAP]]);
      await expect(
        forcedCall(QUESTS.Y, chain, QUESTS.Y.entryA, CAP + 1n),
      ).rejects.toThrow("cap per quest");
      const above = withExecution(
        await forcedCall(QUESTS.Y, chain, QUESTS.Y.entryA, CAP),
        aboveBy(QUESTS.Y.entryA),
      );
      expect(await redeem(saulo, above)).toMatchObject({
        ok: false,
        reason: `CapExceeded(${CAP + 1n}, ${CAP})`,
        message:
          "This vote sends 0.500000000000000001 TRUST through a delegation capped at 0.5 TRUST per quest.",
        hash: null,
      });

      // at: the whole cap passes
      const atCap = await cast(
        "C3 Saulo votes Max at the cap",
        saulo,
        QUESTS.E2E,
        chain,
        [{ termId: QUESTS.E2E.entryB, assets: CAP }],
      );
      expect(
        atCap.vote.casts.map((c) => [c.scaled, c.deposits[0].assets]),
      ).toEqual([[false, CAP]]);

      // a relay below with a lower cap: the lower cap holds
      const sauloToZet = await relay(maxToSaulo, saulo, zet, {
        capPerQuest: RELAY_CAP,
      });
      const relayed = [sauloToZet, maxToSaulo, max.link];
      const relayedAbove = withExecution(
        await forcedCall(QUESTS.Z, relayed, QUESTS.Z.entryA, RELAY_CAP),
        aboveBy(QUESTS.Z.entryA),
      );
      expect(await redeem(zet, relayedAbove)).toMatchObject({
        ok: false,
        reason: `CapExceeded(${RELAY_CAP + 1n}, ${RELAY_CAP})`,
        hash: null,
      });
      const zetCast = await cast(
        "C3 Zet votes Max through Saulo’s relay at its cap (3 links)",
        zet,
        QUESTS.Z,
        relayed,
        [{ termId: QUESTS.Z.entryA, assets: CAP }],
      );
      expect(
        zetCast.vote.casts.map((c) => [c.scaled, c.cap, c.deposits[0].assets]),
      ).toEqual([[true, RELAY_CAP, RELAY_CAP]]);
    });

    it("C4. domain: a quest-scoped delegation elsewhere, a narrowed relay elsewhere, a forged widening relay: all refused", async () => {
      const [Y, Z] = [QUESTS.Y, QUESTS.Z];
      const refusedOnZ = async (
        carrier: Party,
        chain: SignedDelegation[],
        domainId: Hex,
      ) => {
        const vote = await plan(carrier, Z, chain, [
          { termId: Z.entryB, assets: VOTE },
        ]);
        expect(vote.call).toBeNull();
        expect(vote.notCast.map((n) => n.reason)).toEqual(["out-of-domain"]);
        expect(
          await redeem(carrier, await forcedCall(Z, chain, Z.entryB)),
        ).toMatchObject({
          ok: false,
          reason: `QuestNotInDomain(${Z.id}, ${domainId})`,
          message: "This quest is outside the delegation’s domain.",
          hash: null,
        });
      };

      // a delegation scoped to Y: votes on Y, refused on Z
      const scoped = await delegate(max, saulo, { domainId: Y.id });
      await cast(
        "C4 Saulo votes Max on the delegation’s quest",
        saulo,
        Y,
        [scoped, max.link],
        [{ termId: Y.entryB, assets: VOTE }],
      );
      await refusedOnZ(saulo, [scoped, max.link], Y.id);

      // a collection delegation, relayed narrowed to Y: Zet is refused on Z
      const wide = await delegate(max, saulo);
      const narrowed = await relay(wide, saulo, zet, { domainId: Y.id });
      await refusedOnZ(zet, [narrowed, wide, max.link], Y.id);

      // a relay widening a Y-scoped parent to the collection: the services refuse to build it,
      // so it is built by hand (its terms rewritten) and signed by Saulo's key; the parent still holds
      const scopedAgain = await delegate(max, saulo, { domainId: Y.id });
      expect(() =>
        buildRelay({
          config,
          parent: scopedAgain,
          carrierManager: saulo.manager.address,
          nextManager: zet.manager.address,
          delegateLink: null,
          domainId: config.collectionId,
        }),
      ).toThrow("narrows the collection");
      const honest = buildRelay({
        config,
        parent: scopedAgain,
        carrierManager: saulo.manager.address,
        nextManager: zet.manager.address,
        delegateLink: null,
      });
      const widened = await signDelegationWithKey(
        saulo.key,
        {
          ...honest,
          caveats: honest.caveats.map((c) =>
            c.enforcer.toLowerCase() === config.enforcer.toLowerCase()
              ? {
                  ...c,
                  terms: encodeLinkedTerms({
                    wallet: max.address,
                    domainId: config.collectionId,
                    capPerQuest: DELEGATION_CAP,
                    manager: "0x0000000000000000000000000000000000000000",
                    delegateLink:
                      "0x0000000000000000000000000000000000000000000000000000000000000000",
                  }),
                }
              : c,
          ),
        },
        CHAIN,
      );
      await refusedOnZ(zet, [widened, scopedAgain, max.link], Y.id);
    });

    it("C5. window: refused before start + 3 days and after end − 1 day, passes at both boundary seconds; the own vote passes outside", async () => {
      const { opensAt, closesAt, start, end } = window;
      expect([opensAt, closesAt]).toEqual([
        BigInt(STARTS_ON) + 3n * 86_400n,
        BigInt(ENDS_ON) - 86_400n,
      ]);
      const maxToSaulo = await delegate(max, saulo);
      const chain = [maxToSaulo, max.link];
      try {
        // one second before the delegates' window
        await at(opensAt - 1n);
        const early = await plan(saulo, QUESTS.E2E, chain, [
          { termId: QUESTS.E2E.entryA, assets: VOTE },
        ]);
        expect(early.notCast.map((n) => n.reason)).toEqual(["window-not-open"]);
        expect(
          await redeem(
            saulo,
            await forcedCall(QUESTS.E2E, chain, QUESTS.E2E.entryA),
          ),
        ).toMatchObject({
          ok: false,
          reason: `OutsideDelegationWindow(${QUESTS.E2E.id}, ${start}, ${end}, ${opensAt - 1n})`,
          message:
            "Delegated votes on this quest open on Dec 5, 2026, 00:00 UTC.",
          hash: null,
        });
        await ownVote(QUESTS.E2E, [
          { termId: QUESTS.E2E.entryA, side: "for", amount: VOTE },
        ]);

        // the first second
        await at(opensAt);
        const first = await cast(
          "C5 Saulo votes Max at the first second",
          saulo,
          QUESTS.E2E,
          chain,
          [{ termId: QUESTS.E2E.entryA, assets: VOTE }],
        );
        expect(
          (await client.getBlock({ blockNumber: first.receipt.blockNumber }))
            .timestamp,
        ).toBe(opensAt);

        // the last second
        await at(closesAt);
        const last = await cast(
          "C5 Saulo votes Max at the last second",
          saulo,
          QUESTS.Y,
          chain,
          [{ termId: QUESTS.Y.entryA, assets: VOTE }],
        );
        expect(
          (await client.getBlock({ blockNumber: last.receipt.blockNumber }))
            .timestamp,
        ).toBe(closesAt);

        // one second after
        await at(closesAt + 1n);
        const late = await plan(saulo, QUESTS.Z, chain, [
          { termId: QUESTS.Z.entryA, assets: VOTE },
        ]);
        expect(late.notCast.map((n) => n.reason)).toEqual(["window-closed"]);
        expect(
          await redeem(
            saulo,
            await forcedCall(QUESTS.Z, chain, QUESTS.Z.entryA),
          ),
        ).toMatchObject({
          ok: false,
          reason: `OutsideDelegationWindow(${QUESTS.Z.id}, ${start}, ${end}, ${closesAt + 1n})`,
          message:
            "Delegated votes on this quest closed on Dec 10, 2026, 23:59 UTC.",
          hash: null,
        });
        await at(closesAt + 1n);
        await ownVote(QUESTS.Z, [
          { termId: QUESTS.Z.entryA, side: "for", amount: VOTE },
        ]);
      } finally {
        await at(CLOCK);
      }
    });

    it("C6. expiry: an expired delegation and a relay below an expired parent are refused by the TimestampEnforcer", async () => {
      const expiresAt = (await now()) + 600n;
      const expiring = await delegate(max, saulo, { expiresAt });
      const below = await relay(expiring, saulo, zet);
      const split = [{ termId: QUESTS.Z.entryB, assets: VOTE }];
      expect(
        (await plan(saulo, QUESTS.Z, [expiring, max.link], split)).notCast,
      ).toEqual([]);
      try {
        // TimestampEnforcer: valid while block.timestamp < expiresAt
        await at(expiresAt);
        for (const [carrier, chain] of [
          [saulo, [expiring, max.link]],
          [zet, [below, expiring, max.link]],
        ] as const) {
          const vote = await plan(carrier, QUESTS.Z, [...chain], split);
          expect(vote.notCast.map((n) => n.reason)).toEqual(["expired"]);
          expect(
            await redeem(
              carrier,
              await forcedCall(QUESTS.Z, [...chain], QUESTS.Z.entryB),
            ),
          ).toMatchObject({
            ok: false,
            reason: "TimestampEnforcer:expired-delegation",
            message: "This delegation has expired.",
            hash: null,
          });
        }
      } finally {
        await at(CLOCK);
      }
    });

    it("C7. budget: a voting account holding less than the vote: the carried vote is cut to it, the own vote falls back to the wallet", async () => {
      const quest = QUESTS.Y;
      const budget = await client.getBalance({ address: max.votingAccount });
      const low = VOTE / 2n;
      try {
        // the budget spent elsewhere: set on the fork
        await anvil.setBalance({ address: max.votingAccount, value: low });

        const own = await planOwnVote(
          { config, client, links, storage: keys },
          await ownEntries(
            [{ termId: quest.entryB, side: "for", amount: VOTE }],
            quest,
          ),
        );
        expect(own).toMatchObject({
          kind: "wallet",
          reason: "budget-low",
          need: VOTE,
          have: low,
        });
        if (own.kind !== "wallet") throw new Error("Not the wallet fallback");
        // the wallet fallback: the app's direct vote (`useMultivault.depositBatch`) with the plan's lines
        const before = await shares(max.address, quest.entryB);
        const hash = await max.wallet.sendTransaction({
          to: config.multivault,
          data: encodeFunctionData({
            abi: multivaultV2Abi,
            functionName: "depositBatch",
            args: [
              max.address,
              own.deposits.map((d) => d.termId),
              own.deposits.map(() => own.curveId),
              own.deposits.map((d) => d.assets),
              own.deposits.map((d) => d.minShares),
            ],
          }),
          value: own.total,
          gas: GAS,
        });
        expect((await client.waitForTransactionReceipt({ hash })).status).toBe(
          "success",
        );
        expect(await shares(max.address, quest.entryB)).toBeGreaterThan(before);
        expect(await client.getBalance({ address: max.votingAccount })).toBe(
          low,
        );

        // the carried vote: the planner cuts it to what the voting account holds
        const maxToSaulo = await delegate(max, saulo);
        const chain = [maxToSaulo, max.link];
        const cut = await plan(saulo, quest, chain, [
          { termId: quest.entryA, assets: VOTE },
        ]);
        expect(
          cut.casts.map((c) => [c.scaled, c.balance, c.deposits[0].assets]),
        ).toEqual([[true, low, low]]);
        // more than it holds (only a balance dropping between plan and send reaches it): refused, nothing
        // sent; the voting account's call fails with no revert data, and the simulation names the budget
        const refused = await redeem(
          saulo,
          await forcedCall(quest, chain, quest.entryA),
        );
        expect(refused).toEqual({
          ok: false,
          reason: "budget-low",
          message: BUDGET_SHORT_MESSAGE,
          votingAccount: max.votingAccount,
          need: VOTE,
          have: low,
          hash: null,
        });

        // an empty voting account: the voice is left out
        await anvil.setBalance({ address: max.votingAccount, value: 0n });
        const empty = await plan(saulo, quest, chain, [
          { termId: quest.entryA, assets: VOTE },
        ]);
        expect(empty.call).toBeNull();
        expect(empty.notCast.map((n) => n.reason)).toEqual(["empty-balance"]);
      } finally {
        await anvil.setBalance({ address: max.votingAccount, value: budget });
      }
    });

    it("C8. counter stake: the planner skips the delegate’s opposite side; Max’s own vote against his delegate’s side is blocked whole", async () => {
      const quest = QUESTS.Z;
      const [forA, againstA] = [quest.entryA, await counterOf(quest.entryA)];
      expect(await shares(max.address, forA)).toBeGreaterThan(0n); // C3 and C5 voted FOR entry A for Max

      // Saulo votes AGAINST entry A with Max's voice, where Max holds FOR
      const maxToSaulo = await delegate(max, saulo);
      const chain = [maxToSaulo, max.link];
      const skipped = await plan(saulo, quest, chain, [
        { termId: againstA, assets: VOTE },
      ]);
      expect(skipped.call).toBeNull();
      expect(skipped.notCast.map((n) => n.reason)).toEqual([
        "holds-other-side",
      ]);
      expect(skipped.dropped).toEqual([
        {
          owner: max.address,
          termId: againstA,
          entryId: expect.any(String),
          holds: "for",
        },
      ]);
      expect(
        await redeem(saulo, await forcedCall(quest, chain, againstA)),
      ).toMatchObject({
        ok: false,
        reason: "MultiVault_HasCounterStake",
        hash: null,
      });
      expect(
        await readUsedFlags(client, {
          config,
          questId: quest.id,
          hashes: [hashOf(maxToSaulo)],
        }),
      ).toEqual({ [hashOf(maxToSaulo)]: false });

      // Saulo votes FOR entry B for Max; Max then votes AGAINST entry B and FOR entry A: blocked whole (ADR 0052)
      await cast("C8 Saulo votes Max FOR entry B", saulo, quest, chain, [
        { termId: quest.entryB, assets: VOTE },
      ]);
      const againstB = await counterOf(quest.entryB);
      const forABefore = await shares(max.address, forA);
      const own = await planOwnVote(
        { config, client, links, storage: keys },
        await ownEntries(
          [
            { termId: againstB, side: "against", amount: VOTE },
            { termId: forA, side: "for", amount: VOTE },
          ],
          quest,
        ),
      );
      expect(own).toEqual({
        kind: "blocked",
        blocked: [
          {
            termId: againstB,
            reason: "holds-other-side",
            stake: {
              owner: max.address,
              termId: againstB,
              entryId: expect.any(String),
              holds: "for",
            },
          },
        ],
      });
      expect(await shares(max.address, forA)).toBe(forABefore);
      expect(await shares(max.address, againstB)).toBe(0n);
    });

    it("C9. deposits only: a chain whose execution withdraws is refused, delegated or own", async () => {
      const quest = QUESTS.E2E;
      const held = await shares(max.address, quest.entryA);
      expect(held).toBeGreaterThan(0n);
      // hand-built on purpose: the services never build a withdrawal through a chain
      const toRedeem = (batch: boolean) => (target: Address) =>
        encodeSingleExecution({
          target,
          value: 0n,
          callData: batch
            ? encodeFunctionData({
                abi: multivaultV2Abi,
                functionName: "redeemBatch",
                args: [max.address, [quest.entryA], [curveId], [held], [0n]],
              })
            : encodeFunctionData({
                abi: multivaultV2Abi,
                functionName: "redeem",
                args: [max.address, quest.entryA, curveId, held, 0n],
              }),
        });

      const maxToSaulo = await delegate(max, saulo);
      for (const batch of [false, true]) {
        const call = withExecution(
          await forcedCall(quest, [maxToSaulo, max.link], quest.entryA),
          toRedeem(batch),
        );
        expect(await redeem(saulo, call)).toMatchObject({
          ok: false,
          reason: `DelegateCannotRedeem(${saulo.manager.address}, ${max.address})`,
          message:
            "A delegate only deposits: withdrawing is left to the voice’s owner.",
          hash: null,
        });
      }
      // the owner's own DM through the manager link alone: deposits only too (ADR 0033)
      const ownCall = withExecution(
        await forcedCall(quest, [max.link], quest.entryA),
        toRedeem(false),
      );
      expect(await redeem(max, ownCall)).toMatchObject({
        ok: false,
        reason: `DelegateCannotRedeem(${max.manager.address}, ${max.address})`,
        hash: null,
      });
      expect(await shares(max.address, quest.entryA)).toBe(held);
      if (GAS_REPORT) {
        const json = (value: unknown) =>
          JSON.stringify(
            value,
            (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
            2,
          );
        writeFileSync(GAS_REPORT, json(gasLines));
      }
    });
  },
);
