import { type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
/**
 * Fork test: Quest delegations end to end (spec/plan/quest-delegation.md step 4,
 * ADRs 0004, 0005, 0008, 0012-0014) on an anvil fork of Intuition testnet 13579,
 * against the real MultiVault, DelegationManager, EntryPoint, HybridDeleGator and
 * TimestampEnforcer, with `QuestVoteEnforcer` compiled from `contracts/` and
 * deployed on the fork.
 *
 *   anvil --odyssey --fork-url https://testnet.rpc.intuition.systems/http --gas-limit 30000000 --port 8548
 *   (--odyssey gives the fork the chain's P-256 precompile, which the browser key's checks need)
 *   (cd contracts && forge build)
 *   FORK_RPC_URL=http://127.0.0.1:8548 bunx vitest run delegation.fork
 *
 * QUEST_VOTE_ENFORCER_ARTIFACT=<path to QuestVoteEnforcer.json> reads another build.
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork, and moves the fork's
 * clock forward in its last test: every atom, triple and position is a fixture.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  isHex,
  parseAbi,
  parseEther,
  stringToHex,
  type Abi,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import {
  entryPoint07Abi,
  toPackedUserOperation,
} from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import {
  scheduleWitnessCandidates,
  type ScheduleTriple,
} from "../quests/schedule";
import {
  accountOpOutcome,
  accountUserOpHash,
  buildHandleOpsCall,
  signAccountUserOp,
} from "./account-operation";
import {
  buildAddKeyUserOp,
  createBrowserKey,
  signDelegationWithKey,
} from "./browser-key";
import { verifyChain } from "./chain-verification";
import {
  planDelegateVote,
  type CarriedChain,
  type DelegateVoteInput,
} from "./delegate-vote";
import {
  readDelegationWindow,
  windowStatus,
  type DelegationWindow,
} from "./delegation-window";
import { buildDelegation, buildRelay, expiryOf } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
  questVoteEnforcerAbi,
  readEntryWitness,
  readUsedFlags,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import {
  buildRevocationUserOp,
  buildRevokeRelayCall,
  preflightRevocation,
} from "./revocation";
import { signDelegation } from "./signing";
import { buildVotesCall, preflightCall, type QuestVoteArgs } from "./vote";
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  type WalletCall,
} from "./voting-account";

const RPC = process.env.FORK_RPC_URL;
/** `forge build` output; QUEST_VOTE_ENFORCER_ARTIFACT points at another build of the same contract. */
const ARTIFACT =
  process.env.QUEST_VOTE_ENFORCER_ARTIFACT ??
  fileURLToPath(
    new URL(
      "../../../../contracts/out/QuestVoteEnforcer.sol/QuestVoteEnforcer.json",
      import.meta.url,
    ),
  );
const MV = INTUITION_NETWORKS.testnet.multivault;
const CHAIN = intuitionTestnet.id;
/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;
const VOTE_GAS = 12_000_000n;
const DAY = 86_400n;

// The app's ontology atoms on 13579 (ADR 0008), as contracts/test/fork/QuestVoteEnforcer.fork.t.sol pins them.
const COLLECTION: Hex =
  "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659";
const BEST_OF: Hex =
  "0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313";
const STARTS_ON: Hex =
  "0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c";
const ENDS_ON: Hex =
  "0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6";

const managerAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

type Party = {
  account: PrivateKeyAccount;
  address: Address;
  wallet: ReturnType<
    typeof createWalletClient<
      ReturnType<typeof http>,
      typeof intuitionTestnet,
      PrivateKeyAccount
    >
  >;
  /** Set by `onboard`. */
  va: Address;
};

/** The compiled `QuestVoteEnforcer`: abi and creation bytecode from a forge artifact. */
function enforcerArtifact(): { abi: Abi; bytecode: Hex } {
  const artifact: unknown = JSON.parse(readFileSync(ARTIFACT, "utf8"));
  if (
    !artifact ||
    typeof artifact !== "object" ||
    !("abi" in artifact) ||
    !("bytecode" in artifact)
  ) {
    throw new Error(`Not a forge artifact: ${ARTIFACT}`);
  }
  const bytecode = (artifact.bytecode as { object?: unknown }).object; // forge artifact layout: bytecode.object
  if (typeof bytecode !== "string" || !isHex(bytecode))
    throw new Error(`No bytecode in ${ARTIFACT}: run forge build`);
  return { abi: artifact.abi as Abi, bytecode }; // forge artifact layout: abi is the contract's JSON ABI
}

describe.skipIf(!RPC)(
  "Quest delegations on a 13579 fork (step 4)",
  { timeout: 600_000 },
  () => {
    let client: PublicClient;
    let anvil: ReturnType<typeof createTestClient>;
    let curveId: bigint;
    let config: QuestVoteEnforcerConfig;
    let admin: Party;
    let quest: Hex;
    let entry1: Hex;
    let entry2: Hex;
    let triple1: Hex;
    let triple2: Hex;
    let window: DelegationWindow;

    const party = async (): Promise<Party> => {
      const account = privateKeyToAccount(generatePrivateKey());
      await anvil.setBalance({
        address: account.address,
        value: parseEther("100"),
      });
      const wallet = createWalletClient({
        chain: intuitionTestnet,
        transport: http(RPC),
        account,
      });
      // va and self are set by onboard before any use
      return { account, address: account.address, wallet } as Party;
    };

    const send = async (
      from: Party,
      call: WalletCall & { gas?: bigint },
    ): Promise<TransactionReceipt> => {
      const hash = await from.wallet.sendTransaction({
        to: call.to,
        data: call.data,
        value: call.value,
        gas: call.gas ?? GAS,
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      expect(receipt.status).toBe("success");
      return receipt;
    };

    const vault = { address: MV, abi: multivaultV2Abi } as const;
    const shares = (who: Address, term: Hex) =>
      client.readContract({
        ...vault,
        functionName: "getShares",
        args: [who, term, curveId],
      });
    const now = async () => (await client.getBlock()).timestamp;
    const warpTo = async (timestamp: bigint) => {
      await anvil.setNextBlockTimestamp({ timestamp });
      await anvil.mine({ blocks: 1 });
    };

    const createAtom = async (from: Party, data: Hex): Promise<Hex> => {
      const id = await client.readContract({
        ...vault,
        functionName: "calculateAtomId",
        args: [data],
      });
      if (
        await client.readContract({
          ...vault,
          functionName: "isTermCreated",
          args: [id],
        })
      )
        return id;
      const cost = await client.readContract({
        ...vault,
        functionName: "getAtomCost",
      });
      await send(from, {
        to: MV,
        data: encodeFunctionData({
          ...vault,
          functionName: "createAtoms",
          args: [[data], [cost]],
        }),
        value: cost,
      });
      return id;
    };

    const createTriple = async (
      from: Party,
      s: Hex,
      p: Hex,
      o: Hex,
    ): Promise<Hex> => {
      const id = await client.readContract({
        ...vault,
        functionName: "calculateTripleId",
        args: [s, p, o],
      });
      if (
        await client.readContract({
          ...vault,
          functionName: "isTermCreated",
          args: [id],
        })
      )
        return id;
      const cost = await client.readContract({
        ...vault,
        functionName: "getTripleCost",
      });
      await send(from, {
        to: MV,
        data: encodeFunctionData({
          ...vault,
          functionName: "createTriples",
          args: [[s], [p], [o], [cost]],
        }),
        value: cost,
      });
      return id;
    };

    /** `(quest, predicate, "<seconds>")` and the holder's deposit on it, as an admin schedules (ADR 0002). */
    const holdDate = async (
      holder: Party,
      predicate: Hex,
      seconds: bigint,
    ): Promise<ScheduleTriple> => {
      const text = seconds.toString();
      const atom = await createAtom(holder, stringToHex(text));
      const triple = await createTriple(holder, quest, predicate, atom);
      await send(holder, {
        to: MV,
        data: encodeFunctionData({
          ...vault,
          functionName: "deposit",
          args: [holder.address, triple, curveId, 0n],
        }),
        value: parseEther("0.01"),
      });
      // the indexer's view of the triple, as `findHeldScheduleTriples` returns it
      return {
        creator_id: holder.address.toLowerCase(),
        predicate: { label: predicate === STARTS_ON ? "starts_on" : "ends_on" },
        object: { label: text, data: text },
        positions: [
          {
            account_id: holder.address.toLowerCase(),
            shares: (await shares(holder.address, triple)).toString(),
          },
        ],
      };
    };

    /** ADR 0012: the voting account deployed, approved for deposits only, funded with the delegation budget. */
    const onboard = async (
      p: Party,
      fund = parseEther("3"),
    ): Promise<Party> => {
      const account = await deriveVotingAccount(CHAIN, p.address);
      await send(p, buildDeployCall(account));
      await send(p, buildApproveCall(MV, account.address));
      await send(p, buildFundCall(account.address, fund));
      p.va = account.address;
      return p;
    };

    /** The wallet's own vote, direct to the vault as the app sends it (ADR 0012). */
    const directDeposit = (p: Party, term: Hex, assets: bigint) =>
      send(p, {
        to: MV,
        data: encodeFunctionData({
          ...vault,
          functionName: "deposit",
          args: [p.address, term, curveId, 0n],
        }),
        value: assets,
      });

    const delegate = async (
      owner: Party,
      to: Party,
      opts: { domainId?: Hex; capPerQuest?: bigint; expiresAt?: bigint } = {},
    ) =>
      signDelegation(
        owner.wallet,
        buildDelegation({
          config,
          ownerVotingAccount: owner.va,
          ownerWallet: owner.address,
          delegateWallet: to.address,
          domainId: opts.domainId ?? COLLECTION,
          capPerQuest: opts.capPerQuest ?? parseEther("1"),
          ...(opts.expiresAt === undefined
            ? {}
            : { expiresAt: opts.expiresAt }),
        }),
        CHAIN,
      );

    const relay = async (
      carrier: Party,
      next: Party,
      parent: Delegation,
      opts: { domainId?: Hex; capPerQuest?: bigint } = {},
    ) =>
      signDelegation(
        carrier.wallet,
        buildRelay({
          config,
          parent,
          carrierWallet: carrier.address,
          nextWallet: next.address,
          ...opts,
        }),
        CHAIN,
      );

    const entryOf = (t: Hex) =>
      t === triple1 ? entry1 : t === triple2 ? entry2 : undefined;

    /** The delegate's plan: its own split repeated on every chain it carries (ADR 0013). */
    const plan = async (
      d: Party,
      carried: CarriedChain[],
      deposits: DelegateVoteInput["deposits"],
    ) =>
      planDelegateVote(client, {
        config,
        wallet: d.address,
        slippageBps: 100n,
        deposits,
        questId: quest,
        entryOf,
        window,
        now: await now(),
        carried,
      });

    /** One carried deposit built past the planner, to reach what the enforcer itself refuses. */
    const carriedCall = (chain: Delegation[], owner: Address) => {
      if (window.kind !== "scheduled") throw new Error("unscheduled fixture");
      const questArgs: QuestVoteArgs = {
        config,
        questId: quest,
        entryOf,
        startsOn: window.startsOn,
        endsOn: window.endsOn,
      };
      return buildVotesCall({
        multivault: MV,
        curveId,
        voices: [
          {
            chain,
            wallet: owner,
            deposits: [
              { termId: triple1, assets: parseEther("0.1"), minShares: 0n },
            ],
          },
        ],
        quest: questArgs,
      });
    };

    const vote = async (
      d: Party,
      call: (WalletCall & { data: Hex }) | null,
    ) => {
      if (!call) throw new Error("nothing to vote");
      expect(await preflightCall(client, d.address, call)).toEqual({
        ok: true,
      });
      return send(d, { ...call, gas: VOTE_GAS });
    };

    const isDisabled = (d: Delegation) =>
      client.readContract({
        address: FRAMEWORK.delegationManager,
        abi: managerAbi,
        functionName: "disabledDelegations",
        args: [getDelegationHashOffchain(d)],
      });

    beforeAll(async () => {
      const transport = http(RPC);
      client = createPublicClient({
        chain: intuitionTestnet,
        transport,
        pollingInterval: 200,
      });
      anvil = createTestClient({
        chain: intuitionTestnet,
        transport,
        mode: "anvil",
      });
      admin = await party();
      curveId = (
        await client.readContract({
          ...vault,
          functionName: "getBondingCurveConfig",
        })
      ).defaultCurveId;

      // Fixture quest in the app's collection, with two entries, tagged per run.
      const tag = admin.address.slice(2, 10);
      const atom = (name: string) =>
        createAtom(admin, stringToHex(`delegation-fork ${tag} ${name}`));
      [quest, entry1, entry2] = [
        await atom("quest"),
        await atom("entry 1"),
        await atom("entry 2"),
      ];
      await createTriple(admin, quest, BEST_OF, COLLECTION);
      triple1 = await createTriple(admin, entry1, BEST_OF, quest);
      triple2 = await createTriple(admin, entry2, BEST_OF, quest);

      // QuestVoteEnforcer as the deploy script builds it: the admin owns it and is listed.
      const { abi, bytecode } = enforcerArtifact();
      const hash = await admin.wallet.deployContract({
        abi,
        bytecode,
        args: [
          {
            multiVault: MV,
            collectionId: COLLECTION,
            bestOfId: BEST_OF,
            startsOnId: STARTS_ON,
            endsOnId: ENDS_ON,
            delegateOpens: DELEGATE_OPENS,
            delegateCloses: DELEGATE_CLOSES,
          },
          admin.address,
          [admin.address],
        ],
        gas: 10_000_000n,
      });
      const deployed = (await client.waitForTransactionReceipt({ hash }))
        .contractAddress;
      if (!deployed)
        throw new Error("QuestVoteEnforcer deployment returned no address");
      config = {
        chainId: CHAIN,
        multivault: MV,
        enforcer: getAddress(deployed),
        collectionId: COLLECTION,
        bestOfId: BEST_OF,
        startsOnId: STARTS_ON,
        endsOnId: ENDS_ON,
      };

      // Started 3 days ago, ends in 2: the delegation window is open from now for a day.
      const at = await now();
      const triples = [
        await holdDate(admin, STARTS_ON, at - 3n * DAY),
        await holdDate(admin, ENDS_ON, at + 2n * DAY),
      ];
      // A later start held by someone the indexer lists but the enforcer does not.
      const impostor = await party();
      triples.push(await holdDate(impostor, STARTS_ON, at - DAY));
      const candidates = scheduleWitnessCandidates(triples, {
        admins: [admin.address, impostor.address],
        startsOn: "starts_on",
        endsOn: "ends_on",
      });
      // the impostor's later start comes first: the read must still find the admin's
      const order = candidates.startsOn.map((c) => c.admin);
      if (order.join() !== [impostor.address, admin.address].join())
        throw new Error(`Witness candidates out of order: ${order.join(", ")}`);
      window = await readDelegationWindow(client, {
        config,
        questId: quest,
        candidates,
      });
    }, 600_000);

    it("the deployed enforcer holds the offsets the app uses; the window is read from admin-held timestamps", async () => {
      const read = (functionName: "DELEGATE_OPENS" | "DELEGATE_CLOSES") =>
        client.readContract({
          address: config.enforcer,
          abi: questVoteEnforcerAbi,
          functionName,
        });
      expect(BigInt(await read("DELEGATE_OPENS"))).toBe(DELEGATE_OPENS);
      expect(BigInt(await read("DELEGATE_CLOSES"))).toBe(DELEGATE_CLOSES);
      expect(window).toMatchObject({
        kind: "scheduled",
        startsOn: { admin: admin.address },
        endsOn: { admin: admin.address },
      });
      if (window.kind !== "scheduled") return;
      expect(window.opensAt).toBe(window.start + DELEGATE_OPENS);
      expect(window.end - window.start).toBe(5n * DAY);
      expect(windowStatus(window, await now())).toBe("open");
    });

    it("the owner votes FOR and AGAINST directly from the wallet; a delegate’s line opposite it is dropped", async () => {
      const o = await onboard(await party());
      const against = await client.readContract({
        ...vault,
        functionName: "getCounterIdFromTripleId",
        args: [triple2],
      });
      const witness = await readEntryWitness(client, {
        multivault: MV,
        termIds: [triple1, against],
      });
      expect(witness).toMatchObject({ kind: "ok", questId: quest });
      if (witness.kind !== "ok") return;
      expect([triple1, against].map(witness.entryOf)).toEqual([entry1, entry2]);

      const VOTE = parseEther("0.1");
      const vaBefore = await client.getBalance({ address: o.va });
      await directDeposit(o, triple1, VOTE);
      await directDeposit(o, against, VOTE);
      expect(await shares(o.address, triple1)).toBeGreaterThan(0n);
      expect(await shares(o.address, against)).toBeGreaterThan(0n);
      // the delegation budget is untouched by the owner's own vote
      expect(await client.getBalance({ address: o.va })).toBe(vaBefore);

      // The owner holds AGAINST entry 2: a delegate's FOR there is left out, the rest of the voice is cast (ADR 0013).
      const d = await onboard(await party());
      const oToD = await delegate(o, d);
      const split = [
        { termId: triple1, assets: VOTE },
        { termId: triple2, assets: VOTE },
      ];
      const planned = await plan(
        d,
        [{ chain: [oToD], owner: o.address }],
        split,
      );
      expect(planned.dropped).toEqual([
        {
          owner: o.address,
          termId: triple2,
          entryId: entry2,
          holds: "against",
        },
      ]);
      expect(
        planned.casts.map((cast) => [
          cast.owner,
          cast.deposits.map((l) => l.termId),
        ]),
      ).toEqual([[o.address, [triple1]]]);
      const heldBefore = await shares(o.address, triple1);
      await vote(d, planned.call);
      expect(await shares(o.address, triple1)).toBeGreaterThan(heldBefore);
      expect(await shares(o.address, triple2)).toBe(0n);

      // Every line blocked: the voice stays out, its delegation unused.
      const e = await onboard(await party());
      const oToE = await delegate(o, e);
      const blocked = await plan(
        e,
        [{ chain: [oToE], owner: o.address }],
        [{ termId: triple2, assets: VOTE }],
      );
      expect(blocked.notCast).toEqual([
        {
          owner: o.address,
          delegationHash: oToE.hash,
          reason: "holds-other-side",
        },
      ]);
      expect(blocked.call).toBeNull();
      expect(
        await readUsedFlags(client, {
          config,
          questId: quest,
          hashes: [oToE.hash],
        }),
      ).toEqual({ [oToE.hash]: false });
    });

    it("a delegate votes its own voice directly, then two carried ones scaled to the cap and to a low balance, in one call", async () => {
      const [a, b, c] = [
        await onboard(await party()),
        await onboard(await party(), parseEther("0.2")),
        await onboard(await party()),
      ];
      const aToC = await delegate(a, c, {
        domainId: COLLECTION,
        capPerQuest: parseEther("0.5"),
      });
      const bToC = await delegate(b, c, {
        domainId: quest,
        capPerQuest: parseEther("2"),
      });
      // ADR 0012: no expiry unless the delegator sets one; the quest window bounds the quest one
      expect([expiryOf(aToC), expiryOf(bToC)]).toEqual([null, null]);
      for (const chain of [[aToC], [bToC]]) {
        expect(
          await verifyChain(client, chain, { redeemer: c.address, config }),
        ).toMatchObject({ ok: true });
      }

      // the delegate's own vote: its wallet, directly; the carried call, which holds only A's and B's
      // voices, is planned once it has landed, so its slippage floors start from that state (ADR 0013)
      await directDeposit(c, triple1, parseEther("0.6"));
      await directDeposit(c, triple2, parseEther("0.4"));
      const p = await plan(
        c,
        [
          { chain: [aToC], owner: a.address },
          { chain: [bToC], owner: b.address },
        ],
        [
          { termId: triple1, assets: parseEther("0.6") },
          { termId: triple2, assets: parseEther("0.4") },
        ],
      );
      expect(p.notCast).toEqual([]);
      expect(
        p.casts.map((cast) => [
          cast.owner,
          cast.scaled,
          cast.deposits.map((l) => l.assets),
        ]),
      ).toEqual([
        [a.address, true, [parseEther("0.3"), parseEther("0.2")]],
        [b.address, true, [parseEther("0.12"), parseEther("0.08")]],
      ]);

      const before = await Promise.all(
        [a, b, c].map((x) => client.getBalance({ address: x.va })),
      );
      await vote(c, p.call);
      expect(await client.getBalance({ address: a.va })).toBe(
        before[0] - parseEther("0.5"),
      );
      expect(await client.getBalance({ address: b.va })).toBe(0n);
      expect(await client.getBalance({ address: c.va })).toBe(before[2]);
      for (const x of [a, b, c]) {
        expect(await shares(x.address, triple1)).toBeGreaterThan(0n);
        expect(await shares(x.address, triple2)).toBeGreaterThan(0n);
      }
      expect(
        await readUsedFlags(client, {
          config,
          questId: quest,
          hashes: [aToC.hash, bToC.hash],
        }),
      ).toEqual({
        [aToC.hash]: true,
        [bToC.hash]: true,
      });
    });

    it("a delegation the browser key signed (ADR 0028) verifies and votes like the wallet’s", async () => {
      const [a, c] = [
        await onboard(await party()),
        await onboard(await party()),
      ];
      const key = await createBrowserKey();
      const addKey = await signAccountUserOp(a.wallet, {
        chainId: CHAIN,
        userOperation: await buildAddKeyUserOp(client, {
          chainId: CHAIN,
          votingAccount: a.va,
          key,
        }),
      });
      await send(
        a,
        buildHandleOpsCall({ userOperation: addKey, beneficiary: a.address }),
      );
      const aToC = await signDelegationWithKey(
        key,
        buildDelegation({
          config,
          ownerVotingAccount: a.va,
          ownerWallet: a.address,
          delegateWallet: c.address,
          domainId: COLLECTION,
          capPerQuest: parseEther("0.5"),
        }),
        CHAIN,
      );
      expect(
        await verifyChain(client, [aToC], { redeemer: c.address, config }),
      ).toMatchObject({ ok: true, owner: a.address });

      const p = await plan(
        c,
        [{ chain: [aToC], owner: a.address }],
        [{ termId: triple1, assets: parseEther("1") }],
      );
      expect(p.notCast).toEqual([]);
      const before = await client.getBalance({ address: a.va });
      const receipt = await vote(c, p.call);
      console.info(
        `a carried vote on a key-signed delegation: ${receipt.gasUsed} gas`,
      );
      expect(await client.getBalance({ address: a.va })).toBe(
        before - parseEther("0.5"),
      );
      expect(await shares(a.address, triple1)).toBeGreaterThan(0n);
    });

    it("a relay narrowed to the quest votes; a second vote on the quest leaves the used delegation not cast", async () => {
      const [a, b, c] = [
        await onboard(await party()),
        await onboard(await party()),
        await onboard(await party()),
      ];
      const aToB = await delegate(a, b);
      const bRelaysA = await relay(b, c, aToB, {
        domainId: quest,
        capPerQuest: parseEther("0.2"),
      });
      expect(
        await verifyChain(client, [bRelaysA, aToB], {
          redeemer: c.address,
          config,
        }),
      ).toMatchObject({ ok: true, owner: a.address });

      const split = [{ termId: triple1, assets: parseEther("0.5") }];
      const first = await plan(
        c,
        [{ chain: [bRelaysA, aToB], owner: a.address }],
        split,
      );
      expect(
        first.casts.map((cast) => [
          cast.owner,
          cast.deposits.map((l) => l.assets),
        ]),
      ).toEqual([[a.address, [parseEther("0.2")]]]);
      await vote(c, first.call);
      expect(await shares(a.address, triple1)).toBeGreaterThan(0n);

      // Used once per quest: the relay's and the parent's flags are both set (ADR 0004).
      const second = await plan(
        c,
        [{ chain: [bRelaysA, aToB], owner: a.address }],
        split,
      );
      expect(second.notCast).toEqual([
        { owner: a.address, delegationHash: bRelaysA.hash, reason: "used" },
      ]);
      expect(second.casts).toEqual([]);
      const byCarrier = await plan(
        b,
        [{ chain: [aToB], owner: a.address }],
        split,
      );
      expect(byCarrier.notCast).toEqual([
        { owner: a.address, delegationHash: aToB.hash, reason: "used" },
      ]);

      // Forced past the planner, the enforcer refuses it, its cause in words.
      const forced = carriedCall([bRelaysA, aToB], a.address);
      expect(await preflightCall(client, c.address, forced)).toEqual({
        ok: false,
        reason: expect.stringMatching(/^DelegationAlreadyUsed/),
        message: "This delegation was already used on this quest.",
      });
    });

    it("revocation: a carrier revokes its relay by a transaction, an owner its delegation by a user operation", async () => {
      const [a, b, c] = [
        await onboard(await party()),
        await onboard(await party()),
        await onboard(await party()),
      ];
      const aToB = await delegate(a, b);
      const bRelaysA = await relay(b, c, aToB);
      const split = [{ termId: triple1, assets: parseEther("0.1") }];

      expect(
        await preflightRevocation(client, {
          delegator: b.address,
          delegations: [bRelaysA],
        }),
      ).toEqual({ ok: true });
      await send(
        b,
        buildRevokeRelayCall({ carrierWallet: b.address, relay: bRelaysA }),
      );
      expect([await isDisabled(bRelaysA), await isDisabled(aToB)]).toEqual([
        true,
        false,
      ]);
      expect(
        await verifyChain(client, [bRelaysA, aToB], {
          redeemer: c.address,
          config,
        }),
      ).toMatchObject({ ok: false, fault: { kind: "disabled" } });
      const relayed = await plan(
        c,
        [{ chain: [bRelaysA, aToB], owner: a.address }],
        split,
      );
      expect(relayed.notCast).toEqual([
        { owner: a.address, delegationHash: bRelaysA.hash, reason: "revoked" },
      ]);

      // The owner's voting account disables its delegation: the wallet signs and sends the user operation (ADR 0012).
      expect(
        await preflightRevocation(client, {
          delegator: a.va,
          delegations: [aToB],
        }),
      ).toEqual({ ok: true });
      const op = await buildRevocationUserOp(client, {
        chainId: CHAIN,
        votingAccount: a.va,
        delegations: [aToB],
      });
      const signed = await signAccountUserOp(a.wallet, {
        chainId: CHAIN,
        userOperation: op,
      });
      const userOpHash = accountUserOpHash(CHAIN, signed);
      expect(
        await client.readContract({
          address: FRAMEWORK.entryPoint,
          abi: entryPoint07Abi,
          functionName: "getUserOpHash",
          args: [toPackedUserOperation(signed)],
        }),
      ).toBe(userOpHash);
      const vaBefore = await client.getBalance({ address: a.va });
      const handleOps = buildHandleOpsCall({
        userOperation: signed,
        beneficiary: a.address,
      });
      const receipt = await send(a, handleOps);
      expect(receipt.gasUsed).toBeLessThan(handleOps.gas);
      expect(accountOpOutcome(receipt.logs, userOpHash)).toEqual({ ok: true });
      expect(await isDisabled(aToB)).toBe(true);
      expect(await client.getBalance({ address: a.va })).toBe(vaBefore);

      const direct = await plan(
        b,
        [{ chain: [aToB], owner: a.address }],
        split,
      );
      expect(direct.notCast).toEqual([
        { owner: a.address, delegationHash: aToB.hash, reason: "revoked" },
      ]);
    });

    // Last: it moves the fork's clock, past an expiry and past the window.
    it("expiry: a delegation votes before its TimestampEnforcer bound and is refused after; then the window closes", async () => {
      const [a, c] = [
        await onboard(await party()),
        await onboard(await party()),
      ];
      const at = await now();
      const expiring = await delegate(a, c, { expiresAt: at + 600n });
      const split = [{ termId: triple1, assets: parseEther("0.1") }];
      const live = await plan(
        c,
        [{ chain: [expiring], owner: a.address }],
        split,
      );
      expect(live.notCast).toEqual([]);
      expect(
        await preflightCall(
          client,
          c.address,
          live.call ?? { to: c.address, value: 0n },
        ),
      ).toEqual({ ok: true });

      await warpTo(at + 601n);
      const late = await plan(
        c,
        [{ chain: [expiring], owner: a.address }],
        split,
      );
      expect(late.notCast).toEqual([
        { owner: a.address, delegationHash: expiring.hash, reason: "expired" },
      ]);
      expect(
        await preflightCall(
          client,
          c.address,
          live.call ?? { to: c.address, value: 0n },
        ),
      ).toEqual({
        ok: false,
        reason: expect.stringMatching(/expired-delegation/),
        message: "This delegation has expired.",
      });

      // Past end − DELEGATE_CLOSES no carried voice is cast; the delegate still votes its own, directly.
      if (window.kind !== "scheduled") throw new Error("unscheduled fixture");
      const fresh = await delegate(a, c);
      await warpTo(window.closesAt + 1n);
      const closed = await plan(
        c,
        [{ chain: [fresh], owner: a.address }],
        split,
      );
      expect(closed.notCast).toEqual([
        {
          owner: a.address,
          delegationHash: fresh.hash,
          reason: "window-closed",
        },
      ]);
      const forced = carriedCall([fresh], a.address);
      expect(await preflightCall(client, c.address, forced)).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/^OutsideDelegationWindow/),
      });
      expect(closed.call).toBeNull();
      const ownBefore = await shares(c.address, triple1);
      await directDeposit(c, triple1, parseEther("0.1"));
      expect(await shares(c.address, triple1)).toBeGreaterThan(ownBefore);
    });
  },
);
