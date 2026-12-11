/**
 * The delegation account scenarios (spec/plan/delegation-account-scenarios.md,
 * A1-E4) run on Intuition TESTNET 13579 with real transactions, through the
 * step 4 services in `src/delegation/`, as the fork suites
 * (`scenarios-loop`, `scenarios-rules`, `scenarios-keys`) run them on a fork.
 * The wallets are the OWS wallets `${OWS_PREFIX}2..10`, signing only through
 * OWS; the browser keys are throwaway testnet keys kept in the state file.
 *
 *   cd packages/core && bun --env-file=<path to apps/web/.env> scripts/scenarios-testnet.ts \
 *     --state=<file outside the repo> [--dry-run] [--only=<scenario ids>] [--app=<url>]
 *
 * Needs INTUITION_PIN_API_KEY (the publications are pinned). The state file
 * holds the wallets' browser keys and the manager links not on the indexer
 * (wallets 2, 9, 10), seeded from the earlier runs; the indexer's links win
 * for the others.
 *
 * Real chain time, no time travel: delegated votes land on the test quests
 * E2E, Y and Z (delegates' window open until 2026-12-10 23:59:59 UTC), own
 * votes on Jeremie's "Implement a feedback" (IMPL) and "Give actionable
 * feedback" (GIVE). Each delegation is fresh (a new salt), so the per-quest
 * flags of earlier runs block nothing. Refusals are simulations of the
 * redeemer's call (`redeemThroughManager` sends nothing when its simulation
 * fails); nothing lands. Before any deposit the receiving wallet is checked
 * to hold no position on the entry's other side (ADR 0013); C8's refusal is
 * the only deposit on an other side tried, and it lands nothing.
 *
 * Wallets: 3 Max, 4 Saulo (DA v2), 5 Zet in A, C and E; 6 the depth chain's
 * owner, 7, 8, 3, 4, 5 its delegates (B1, D1); 9 disables its manager link
 * (D2, D3) and is left unlinked; 10 is the delegate not set up (D4), then
 * holds two live links (D8, the second disabled after); 2 is taken over on
 * DA v2 and moves to DA v3 (D7); 7 and 6 replace their keys (D5, D6).
 *
 * The R steps prove on 13579 the paths the step 5 hooks call: wallet 3
 * withdraws its MultiVault approval of its voting account (R1, ADR 0069);
 * wallet 13 (its own OWS seed) sets up with the uncapped manager link (R2, ADR
 * 0073), saves its delegates through an interrupted then resumed save (R3,
 * `adoptSigned`), carries a delegated vote (R4) and recovers a lost key from
 * the tick list `listSignedByThroughManager` feeds (R5). They ask the app's
 * publisher routes first, as the hooks do: `--app` is the app served locally
 * against 13579.
 */
import { ANY_BENEFICIARY, type Delegation } from "@metamask/smart-accounts-kit";
import {
  encodeSingleExecution,
  getDelegationHashOffchain,
} from "@metamask/smart-accounts-kit/utils";
import {
  decodeFunctionData,
  encodeFunctionData,
  formatEther,
  getAddress,
  hexToBigInt,
  isAddressEqual,
  maxUint256,
  parseAbi,
  parseEther,
  slice,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { z } from "zod";

import {
  accountOpOutcome,
  accountUserOpHash,
  buildHandleOpsCall,
  signAccountUserOp,
} from "../src/delegation/account-operation";
import {
  DEFAULT_SETUP_OPTIONS,
  buildAddSignerUserOp,
  buildSetupCall,
  createAndKeepManagerKey,
  planSetup,
  readSetupState,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupContext,
  buildKeySetupCall,
  sendKeySetupCall,
} from "../src/delegation/account-setup";
import { activeManager } from "../src/delegation/active-manager";
import {
  castCarrierVote,
  planCarrierVote,
} from "../src/delegation/carrier-vote";
import { verifyManagerChain } from "../src/delegation/chain-verification";
import { findCycle } from "../src/delegation/cycles";
import type {
  CurrentDelegation,
  DelegateRow,
} from "../src/delegation/delegate-split";
import {
  planDelegateVote,
  type CarriedChain,
  type SplitLine,
} from "../src/delegation/delegate-vote";
import { readRedemptions, signalCast } from "../src/delegation/delegated-votes";
import {
  buildDeployManagerCall,
  deriveDelegationAccount,
  readManagerState,
  removeSignerCallData,
  type DelegationAccount,
} from "../src/delegation/delegation-account";
import {
  buildDelegation,
  buildRelay,
  delegationTerms,
} from "../src/delegation/delegations";
import { planFollow, runFollow } from "../src/delegation/follow";
import { FRAMEWORK } from "../src/delegation/framework";
import {
  MANAGER_VERSIONS,
  deriveManagers,
} from "../src/delegation/manager-attribution";
import {
  createManagerKey,
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "../src/delegation/manager-key";
import {
  deleteManagerKey,
  loadManagerKey,
  saveManagerKey,
} from "../src/delegation/manager-key-store";
import {
  buildManagerLink,
  delegateLinkOf,
  signManagerLink,
  type DelegateLink,
} from "../src/delegation/manager-link";
import {
  detectRecovery,
  listManagerKeys,
  planResign,
  prepareNewKey,
  recoverKey,
  runResign,
} from "../src/delegation/manager-recovery";
import {
  castOwnVote,
  planOwnVote,
  type OwnVoteEntry,
} from "../src/delegation/own-vote";
import {
  accountLinkTriples,
  checkManagerPublication,
  decodeManagerPublication,
  encodePublication,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  prepareManagerPublication,
  signsForDelegator,
  type ManagerPublication,
} from "../src/delegation/publication";
import {
  checkPublicationThroughManager,
  delegationEdgesThroughManager,
  findCarriedThroughManager,
  listPublishedThroughManager,
  listSignedByThroughManager,
} from "../src/delegation/published-delegations";
import { askPublisher, askUnpublish } from "../src/delegation/publisher-client";
import {
  decodeEnforcerTerms,
  encodeLinkedTerms,
  readUsedFlags,
} from "../src/delegation/quest-vote-enforcer";
import {
  redeemThroughManager,
  simulateRedemption,
  type RedemptionResult,
} from "../src/delegation/redemption";
import { planSave } from "../src/delegation/relay-plan";
import { BUDGET_SHORT_MESSAGE } from "../src/delegation/revert-messages";
import {
  isDisabled,
  revokeDelegation,
  revokeManagerLink,
} from "../src/delegation/revocation";
import { adoptSigned } from "../src/delegation/save-resume";
import {
  signDelegation,
  type SignedDelegation,
} from "../src/delegation/signing";
import {
  buildUserOp,
  runUserOp,
  signUserOpWithKey,
} from "../src/delegation/user-operation";
import {
  buildVotesCall,
  preflightCall,
  type RedeemCall,
} from "../src/delegation/vote";
import {
  buildApproveCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
  readVotingAccountState,
  type WalletCall,
} from "../src/delegation/voting-account";
import { multivaultV2Abi } from "../src/intuition/abi";
import { matchDelegatedCasts } from "../src/quests/resolution";
import { readDelegationEvents } from "../src/quests/resolution-reads";
import {
  CHAIN_ID,
  DrySkip,
  RPC,
  SLIPPAGE_BPS,
  assertTestnet,
  cliFlags,
  client,
  config,
  createRun,
  deployBlock,
  expectOk,
  iso,
  json,
  now,
  owsWallet,
  pin,
  predicates,
  publishedContext,
  publisher,
  readQuest,
  selfTest,
  sleep,
  waitUntil,
  type BaseState,
  type Quest,
  type Wallet,
} from "./testnet-harness";

// ------------------------------------------------------------------ configuration

const {
  dry: DRY,
  stateFile: STATE_FILE,
  only: ONLY,
  flag,
} = cliFlags(process.argv.slice(2));
/** The Quest app served locally against 13579 (`--app=http://localhost:<port>`): the R steps ask its publisher routes. */
const APP_URL = flag("app");

/** The setup's amounts for a new key's float (spec "Setup"), as the earlier runs typed them. */
const FLOAT = parseEther("0.01");
const LINK_CAP = parseEther("0.005");
/** The fixed call gas of a redemption: 500,000 plus 1,000,000 per chain (ADR 0046, `vote.ts`). */
const REDEEM_BASE_GAS = 500_000n;
const GAS_PER_CHAIN = 1_000_000n;

/**
 * Quests and entries, `(entry, best of, quest)` term ids from 13579's indexer
 * on 2026-12-08. E2E, Y and Z are our test quests (delegates' window
 * 2026-12-05 00:00:00 .. 2026-12-10 23:59:59 UTC); IMPL ("Implement a
 * feedback", window opens 2026-12-12) and GIVE ("Give actionable feedback",
 * window closed 2026-12-07) are Jeremie's.
 */
const QUESTS = {
  E2E: [
    "0x5a3b92868c5fe6b2fb5153022ed0977cd59b80a905158042864806cccb512322",
    "0x36098f5a2fc0e42d353e1ee5dedd3d39c34a2be4caba131ab6808e8742a3ce3b",
    "0xde10b63e7ff1899680129c7688d6bba0a4b4dcdc26688cd3841e910a486c047f",
  ],
  Y: [
    "0xa8254390aa3dd7e68fd38a5e192872f6a490ed6c8adcdaf87444663da851e6d3",
    "0xb7f115a6884907d080f56d100541debec1577846dbddd6fa61c69cf8172395e9",
    "0xd8240a5e5a56996993186f96c024d5a030a0a78310514db045e0eb97d32eb059",
  ],
  Z: [
    "0x48247e7c4eafb4eb6ca416bd17d2545ab93a8fcf7935f1d45fb63f15d2e038c8",
    "0x04d88a24d45df038b759747c5e0e7864b567d28ee4d122936a85e4d25b44f165",
    "0x33d593d7acc12af9cc8776fd8b589009d40d98b421fc242b7cd7e1fe87330a8a",
  ],
  IMPL: [
    "0xc69eb88d2c8a8d296ef6e6b1e6bb6a2cb49b49e1c39f34eaf503fed225354538",
    "0x766edea9267519979a6b2616657ca213b3bd7d4fd91c85f294a16e508c43b564",
    "0x8e047b1f00bd72446a96510449b07a6f2785186b5bbafe9a994ea70c95fa97a0",
    "0x9fa5d5d412d99045571e5bbb3488cba364ebe5d735f061bc11621cea1773c2de",
    "0x476d297e418b515b7af3c6af81b27988bae8c1d56ef42243f3909ca6cce24c90",
    "0x6adbdf25fc9087c7ad3279a11e565a8c603347f9fefc24d9fc34c1556a9893ed",
    "0xf2e87b0a84dacfaf10b87906f02d5e985128cd0926c8207431d2f2cdda6fc8be",
  ],
  GIVE: [
    "0x1c60bb00c33f779d7cd88a90b3eb853bb52770839fe3adf29e88da82b0a918f8",
    "0xaddaaa5ce206469fff82727af06d655a904f4abbb62ffbd021f00b1301b1d2a1",
    "0xb7992233ec050e60e3ac17c2237025c45780958cced07c106ab8ccb27d5967ed",
    "0x9951bdc2d185db1ff2085a607c9339889674adc87b226b2df9a69d65fa0aabf4",
    "0xe006ebde90cb29aeb954f0b781c2486a4d63633b8b433293a879dcb727310f5f",
    "0x934ebd63a12c595fa67312a3ea07f6fe073af15c21d88c48f343bc8095af9e46",
  ],
} as const satisfies Record<string, readonly Hex[]>;
type QuestName = keyof typeof QUESTS;
/** A quest read live, its entries in the order above. */
type Q = Quest & { name: QuestName; entries: Hex[] };

// ------------------------------------------------------------------ state

type GasLine = {
  label: string;
  hash: Hex;
  txGasUsed: string;
  callUsed: string;
  callLimit: string;
};

type State = BaseState & {
  /** Manager links not served by the indexer (or newer than it), by wallet number. */
  links: Record<string, SignedDelegation>;
  delegations: Record<string, SignedDelegation>;
  facts: Record<string, string>;
  gas: GasLine[];
  /** The first block of the first run: the resolution's reads start here. */
  startBlock: bigint;
};

const run = createRun<State>({
  dry: DRY,
  stateFile: STATE_FILE,
  only: ONLY,
  initial: () => ({
    done: {},
    keys: {},
    links: {},
    delegations: {},
    facts: {},
    gas: [],
    startBlock: 0n,
  }),
});
const { state, save, step, assert, note, keys } = run;

// ------------------------------------------------------------------ members

/** A wallet as the scenarios use it: its active DA and the manager link naming it. */
type Member = {
  n: number;
  wallet: Address;
  w: Wallet;
  va: Address;
  link: SignedDelegation;
  manager: DelegationAccount;
};

const NUMBERS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
/** Wallet 13 (its own OWS seed, resolved by name): the fresh setup with the uncapped manager link (R2-R5). */
const FRESH = 13;
const wallets = new Map<number, Wallet>(
  [...NUMBERS, FRESH].map((n) => [n, owsWallet(n)]),
);
const members = new Map<number, Member>();
const { published, links } = await publishedContext();

/** The DA `link` names, among the wallet's v1..`MANAGER_VERSIONS`. */
async function managerNamed(
  wallet: Address,
  link: SignedDelegation,
): Promise<DelegationAccount> {
  for (let v = 1; v <= MANAGER_VERSIONS; v++) {
    const dm = await deriveDelegationAccount(CHAIN_ID, wallet, v);
    if (isAddressEqual(dm.address, link.delegate)) return dm;
  }
  throw new Error(`${link.delegate} is no DA of ${wallet}`);
}

/**
 * The stress test kept a link's salt as a number; the services hash and
 * publish the 32-byte hex salt and carry the hash. Same value, same hash.
 */
function normalized(link: SignedDelegation): SignedDelegation {
  const salt: unknown = link.salt;
  if (typeof salt !== "bigint") return link;
  const fixed = { ...link, salt: toHex(salt, { size: 32 }) };
  const hash = hashOf(fixed);
  if (hash !== hashOf(link))
    throw new Error("The normalized salt changed the link’s hash");
  return { ...fixed, hash };
}

/** Reads each wallet's active link (the indexer's, else the state file's) and DA. */
async function loadMember(n: number): Promise<Member> {
  const w = wallets.get(n);
  if (!w) throw new Error(`No wallet ${n}`);
  const wallet = w.account.address;
  const active = await activeManager({ config, client, links }, wallet);
  const stored = state.links[n];
  const link =
    active.kind === "linked" ? active.link : stored && normalized(stored);
  if (!link) throw new Error(`Wallet ${n} has no manager link`);
  const m: Member = {
    n,
    wallet,
    w,
    va: (await deriveVotingAccount(CHAIN_ID, wallet)).address,
    link,
    manager: await managerNamed(wallet, link),
  };
  members.set(n, m);
  return m;
}
const M = (n: number): Member => {
  const m = members.get(n);
  if (!m) throw new Error(`Wallet ${n} not loaded`);
  return m;
};
/** Records a wallet's new manager link (a setup, a move to another DA). */
async function relink(n: number, link: SignedDelegation): Promise<Member> {
  state.links[n] = link;
  save();
  const m = M(n);
  const next = { ...m, link, manager: await managerNamed(m.wallet, link) };
  members.set(n, next);
  return next;
}

const keyOf = async (m: Pick<Member, "n" | "wallet">): Promise<ManagerKey> => {
  const key = await loadManagerKey(CHAIN_ID, m.wallet, keys);
  if (!key) throw new Error(`Wallet ${m.n} has no browser key`);
  return key;
};
const linkOf = async (
  m: Pick<Member, "wallet" | "link">,
): Promise<DelegateLink> => {
  const result = await delegateLinkOf(config, m.wallet, m.link);
  if (!result.ok) throw new Error(`Not a manager link: ${result.reason}`);
  return result.delegateLink;
};
const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

// ------------------------------------------------------------------ quests and reads

let curveId: bigint;
let VOTE: bigint;
// filled for every QuestName in main() before any scenario reads it
const quests = {} as Record<QuestName, Q>;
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
const balance = (address: Address) => client.getBalance({ address });
const hashOf = (d: Delegation) => getDelegationHashOffchain(d);

/** ADR 0013 and the user's rule: a wallet never ends up holding both sides of an entry. */
async function noCounterStake(
  owner: Address,
  terms: readonly Hex[],
): Promise<void> {
  for (const t of terms) {
    const held = await shares(owner, await counterOf(t));
    assert(
      `${short(owner)} holds no position on the other side of ${short(t)}`,
      held === 0n,
      `${held}`,
    );
  }
}

// ------------------------------------------------------------------ gas

const frameSchema: z.ZodType<Frame> = z.lazy(() =>
  z.object({
    from: z.string(),
    to: z.string().optional(),
    input: z.string(),
    gasUsed: z.string(),
    calls: z.array(frameSchema).optional(),
  }),
);
type Frame = {
  from: string;
  to?: string;
  input: string;
  gasUsed: string;
  calls?: Frame[];
};
const flatten = (frame: Frame): Frame[] => [
  frame,
  ...(frame.calls ?? []).flatMap(flatten),
];

/** The DA's execution in a `handleOps` transaction against the call gas it was given, from a `callTracer` trace. */
async function gasOf(label: string, hash: Hex): Promise<GasLine> {
  const [tx, receipt] = await Promise.all([
    client.getTransaction({ hash }),
    client.getTransactionReceipt({ hash }),
  ]);
  const decoded = decodeFunctionData({ abi: entryPoint07Abi, data: tx.input });
  if (decoded.functionName !== "handleOps")
    throw new Error(`Not a handleOps transaction: ${hash}`);
  const [[op]] = decoded.args;
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "debug_traceTransaction",
      params: [hash, { tracer: "callTracer" }],
    }),
  });
  const frames = flatten(
    z.object({ result: frameSchema }).parse(await res.json()).result,
  );
  const toSender = (f: Frame) =>
    !!f.to && isAddressEqual(getAddress(f.to), op.sender);
  const callUsed = frames
    .filter(
      (f) =>
        isAddressEqual(getAddress(f.from), FRAMEWORK.entryPoint) &&
        toSender(f) &&
        f.input.toLowerCase() === op.callData.toLowerCase(),
    )
    .reduce((sum, f) => sum + BigInt(f.gasUsed), 0n);
  const callLimit = BigInt(op.accountGasLimits) & ((1n << 128n) - 1n);
  assert(
    `${label}: the DA's call used ${callUsed} of its ${callLimit} call gas`,
    callUsed > 0n && callUsed <= callLimit,
  );
  const line: GasLine = {
    label,
    hash,
    txGasUsed: receipt.gasUsed.toString(),
    callUsed: callUsed.toString(),
    callLimit: callLimit.toString(),
  };
  state.gas = [...state.gas.filter((g) => g.hash !== hash), line];
  save();
  return line;
}

// ------------------------------------------------------------------ delegations

type DelegateOpts = {
  domainId?: Hex;
  capPerQuest?: bigint;
  expiresAt?: bigint;
  zeroLink?: boolean;
};

/** `owner`'s DA delegates to `to`'s DA (its live link named, ADR 0039), signed by the owner's key; a fresh salt. */
async function delegate(
  owner: Member,
  to: Member,
  opts: DelegateOpts = {},
): Promise<SignedDelegation> {
  return signDelegationWithKey(
    await keyOf(owner),
    buildDelegation({
      config,
      managerLink: owner.link,
      delegateManager: to.manager.address,
      delegateLink: opts.zeroLink ? null : await linkOf(to),
      domainId: opts.domainId ?? config.collectionId,
      capPerQuest: opts.capPerQuest ?? 3n * VOTE,
      expiresAt: opts.expiresAt,
    }),
    CHAIN_ID,
  );
}

/** `carrier` passes `parent` on to `next`'s DA, signed by the carrier's key. */
async function relay(
  carrier: Member,
  parent: SignedDelegation,
  next: Member,
  opts: { domainId?: Hex; capPerQuest?: bigint } = {},
): Promise<SignedDelegation> {
  return signDelegationWithKey(
    await keyOf(carrier),
    buildRelay({
      config,
      parent,
      carrierManager: carrier.manager.address,
      nextManager: next.manager.address,
      delegateLink: await linkOf(next),
      ...opts,
    }),
    CHAIN_ID,
  );
}

/** Keeps a signed delegation in the state file for later scenarios. */
function keep(name: string, d: SignedDelegation): SignedDelegation {
  state.delegations[name] = d;
  save();
  return d;
}
const kept = (name: string): SignedDelegation => {
  const d = state.delegations[name];
  if (!d)
    throw DRY
      ? new DrySkip(`delegation ${name} (made by an earlier scenario)`)
      : new Error(`No delegation ${name}: run its scenario first`);
  return d;
};

// ------------------------------------------------------------------ votes

/** The carrier's vote for the voices it carries, as `planDelegateVote` builds it. */
const plan = async (
  carrier: Member,
  q: Q,
  carried: CarriedChain[],
  split: SplitLine[] = [{ termId: q.entries[1], assets: VOTE }],
) =>
  planDelegateVote(client, {
    config,
    wallet: carrier.wallet,
    slippageBps: SLIPPAGE_BPS,
    deposits: split,
    questId: q.id,
    entryOf: q.entryOf,
    window: q.window,
    now: await now(),
    carried,
  });

/** The redemption the app would send for `chain` whatever the planner says: to read the chain's own answer. */
const forcedCall = (
  owner: Address,
  chain: Delegation[],
  q: Q,
  termId: Hex = q.entries[1],
  assets: bigint = VOTE,
): RedeemCall =>
  buildVotesCall({
    multivault: config.multivault,
    curveId,
    voices: [
      { chain, wallet: owner, deposits: [{ termId, assets, minShares: 0n }] },
    ],
    quest: {
      config,
      questId: q.id,
      entryOf: q.entryOf,
      startsOn: q.window.startsOn,
      endsOn: q.window.endsOn,
    },
  });

/** The owner's own vote through its manager link alone (no window, ADR 0033), built whatever the planner says. */
const ownCall = (
  owner: Address,
  link: Delegation,
  q: Q,
  termId: Hex = q.entries[1],
): RedeemCall =>
  buildVotesCall({
    multivault: config.multivault,
    curveId,
    voices: [
      {
        chain: [link],
        wallet: owner,
        deposits: [{ termId, assets: VOTE, minShares: 0n }],
      },
    ],
    quest: { config, questId: q.id, entryOf: q.entryOf },
  });

/** The DA of `redeemer` runs `call` through `key`: simulated first; a refusal sends nothing. */
async function redeem(
  redeemer: Member,
  call: RedeemCall,
  what: string,
  key?: ManagerKey,
): Promise<RedemptionResult> {
  const k = key ?? (await keyOf(redeemer));
  return redeemThroughManager(client, {
    chainId: CHAIN_ID,
    call,
    key: keyAccount(k),
    submitter: run.keyOf(k, what),
  });
}

/**
 * Plans and casts the carrier's vote for `carried`: every voice cast but the
 * `leftOut` ones, each owner's shares up on each line, its voting account
 * down by what it deposited (a left-out owner's by nothing, its shares
 * unchanged), the carrier's own positions unchanged.
 */
async function voteCarried(
  label: string,
  carrier: Member,
  q: Q,
  carried: CarriedChain[],
  split?: SplitLine[],
  leftOut: Array<{ owner: Address; reason: string }> = [],
) {
  const planned = await plan(carrier, q, carried, split);
  const out = planned.notCast.map((n) => ({
    owner: n.owner,
    reason: n.reason,
  }));
  const what =
    leftOut.length === 0
      ? "the planner casts every voice"
      : `the planner leaves out ${leftOut.map((l) => `${short(l.owner)} (${l.reason})`).join(", ")} and casts the rest`;
  assert(
    `${label}: ${what}`,
    json(out) === json(leftOut) && !!planned.call,
    json(planned.notCast),
  );
  if (!planned.call) throw new Error("No call planned");
  const owners = [
    ...new Map(
      carried.map((c) => [c.owner.toLowerCase(), getAddress(c.owner)]),
    ).values(),
  ];
  const terms = [
    ...new Set(planned.casts.flatMap((c) => c.deposits.map((d) => d.termId))),
  ];
  for (const o of owners) await noCounterStake(o, terms);
  const before = await Promise.all(
    owners.map(async (o) => ({
      o,
      va: await balance((await deriveVotingAccount(CHAIN_ID, o)).address),
      s: await Promise.all(terms.map((t) => shares(o, t))),
    })),
  );
  const carrierBefore = await Promise.all(
    terms.map((t) => shares(carrier.wallet, t)),
  );
  const result = await redeem(carrier, planned.call, label);
  const hash = expectOk(result, label);
  await gasOf(label, hash);
  for (const b of before) {
    const spent = planned.casts
      .filter((c) => isAddressEqual(c.owner, b.o))
      .reduce(
        (sum, c) => sum + c.deposits.reduce((s, d) => s + d.assets, 0n),
        0n,
      );
    const after = await Promise.all(terms.map((t) => shares(b.o, t)));
    const touched = terms.filter((t) =>
      planned.casts.some(
        (c) =>
          isAddressEqual(c.owner, b.o) &&
          c.deposits.some((d) => d.termId === t),
      ),
    );
    if (leftOut.some((l) => isAddressEqual(l.owner, b.o)))
      assert(
        `${label}: no shares moved on ${short(b.o)}'s wallet`,
        touched.length === 0 && after.every((s, i) => s === b.s[i]),
      );
    else
      assert(
        `${label}: shares on ${short(b.o)}'s wallet`,
        touched.every((t) => after[terms.indexOf(t)] > b.s[terms.indexOf(t)]),
      );
    const va = await balance(
      (await deriveVotingAccount(CHAIN_ID, b.o)).address,
    );
    assert(
      `${label}: ${short(b.o)}'s voting account paid ${formatEther(spent)}`,
      va === b.va - spent,
      `${formatEther(b.va)} -> ${formatEther(va)}`,
    );
  }
  const carrierAfter = await Promise.all(
    terms.map((t) => shares(carrier.wallet, t)),
  );
  assert(
    `${label}: the carrier's own positions unchanged`,
    carrierAfter.every((s, i) => s === carrierBefore[i]),
  );
  return { hash, planned };
}

/**
 * The planner leaves `chain` out for `reason` (null: not asked), and the
 * forced call is refused with `refusal`; nothing moves.
 */
async function expectRefused(
  label: string,
  carrier: Member,
  owner: Address,
  chain: Delegation[],
  q: Q,
  reason: string | null,
  refusal: RegExp | string,
  opts: { termId?: Hex; key?: ManagerKey; call?: RedeemCall } = {},
) {
  const termId = opts.termId ?? q.entries[1];
  if (reason) {
    const planned = await plan(
      carrier,
      q,
      [{ chain, owner }],
      [{ termId, assets: VOTE }],
    );
    assert(
      `${label}: the planner leaves it out (${reason})`,
      planned.call === null &&
        planned.notCast.map((n) => n.reason).join() === reason,
      json(planned.notCast),
    );
  }
  const va = (await deriveVotingAccount(CHAIN_ID, owner)).address;
  const [before, budget] = await Promise.all([
    shares(owner, termId),
    balance(va),
  ]);
  const result = await redeem(
    carrier,
    opts.call ?? forcedCall(owner, chain, q, termId),
    label,
    opts.key,
  );
  const got = result.ok ? "ok" : result.reason;
  const matches =
    typeof refusal === "string" ? got === refusal : refusal.test(got);
  assert(
    `${label}: refused ${typeof refusal === "string" ? refusal : refusal.source}`,
    !result.ok && result.hash === null && matches,
    got,
  );
  assert(
    `${label}: nothing moved`,
    (await shares(owner, termId)) === before && (await balance(va)) === budget,
  );
  return result;
}

/** The owner's own vote through its DA, popup-free (ADR 0033): the transaction hash. */
async function ownVote(
  label: string,
  m: Member,
  q: Q,
  termId: Hex,
  amount: bigint = VOTE,
): Promise<Hex> {
  await noCounterStake(m.wallet, [termId]);
  const entries: OwnVoteEntry[] = [{ termId, side: "for", amount }];
  const planned = await planOwnVote(
    { config, client, links: linksWithState, storage: keys },
    {
      wallet: m.wallet,
      questId: q.id,
      entryOf: q.entryOf,
      slippageBps: SLIPPAGE_BPS,
      entries,
    },
  );
  assert(
    `${label}: the own vote goes through the DA`,
    planned.kind === "manager",
    planned.kind === "manager" ? "" : json(planned),
  );
  if (planned.kind !== "manager") throw new Error("Not through the DA");
  const [before, budget] = await Promise.all([
    shares(m.wallet, termId),
    balance(m.va),
  ]);
  const hash = expectOk(
    await castOwnVote(client, {
      chainId: CHAIN_ID,
      plan: planned,
      submitter: run.keyOf(await keyOf(m), label),
    }),
    label,
  );
  await gasOf(label, hash);
  assert(
    `${label}: shares on wallet ${m.n}`,
    (await shares(m.wallet, termId)) > before,
  );
  assert(
    `${label}: paid by its voting account`,
    (await balance(m.va)) === budget - amount,
  );
  assert(
    `${label}: none on the voting account`,
    (await shares(m.va, termId)) === 0n,
  );
  assert(
    `${label}: signalCast reads it as own`,
    json(await castOf(m, hash)) === json({ kind: "own" }),
  );
  return hash;
}

/** The app's direct vote from the wallet (`useMultivault.depositBatch`) with an own plan's lines. */
async function walletVote(
  label: string,
  m: Member,
  own: {
    curveId: bigint;
    deposits: Array<{ termId: Hex; assets: bigint; minShares: bigint }>;
    total: bigint;
  },
): Promise<Hex> {
  await noCounterStake(
    m.wallet,
    own.deposits.map((d) => d.termId),
  );
  const before = await Promise.all(
    own.deposits.map((d) => shares(m.wallet, d.termId)),
  );
  const hash = await run.sendFromWallet(
    m.w,
    {
      to: config.multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "depositBatch",
        args: [
          m.wallet,
          own.deposits.map((d) => d.termId),
          own.deposits.map(() => own.curveId),
          own.deposits.map((d) => d.assets),
          own.deposits.map((d) => d.minShares),
        ],
      }),
      value: own.total,
    },
    label,
  );
  const after = await Promise.all(
    own.deposits.map((d) => shares(m.wallet, d.termId)),
  );
  assert(
    `${label}: shares on wallet ${m.n}`,
    after.every((s, i) => s > before[i]),
  );
  return hash;
}

/** How the deposit `owner`'s VA paid for in `hash` reads in the app (`signalCast`). */
const castOf = async (
  owner: Member,
  hash: Hex,
  candidates: Address[] = [...members.values()].map((m) => m.wallet),
) =>
  signalCast(
    {
      deposit: {
        sender_id: owner.va,
        receiver_id: owner.wallet,
        receiver: null,
      },
    },
    (await readRedemptions(client, [hash]))[hash.toLowerCase()],
    await deriveManagers(CHAIN_ID, candidates),
  );

/** The resolution's delegated casts on `q` for `owners` in transaction `hash`, as `[member, delegate]`. */
async function castsIn(
  q: Q,
  owners: Member[],
  hash: Hex,
  termIds: Hex[] = q.entries.slice(1),
  candidates: Address[] = [...members.values()].map((m) => m.wallet),
) {
  const events = await readDelegationEvents(client, {
    multivault: config.multivault,
    enforcer: config.enforcer,
    delegationManager: FRAMEWORK.delegationManager,
    questId: q.id,
    votingAccounts: owners.map((m) => m.va),
    fromBlock: state.startBlock,
    toBlock: await client.getBlockNumber(),
  });
  return matchDelegatedCasts({
    delegationManager: FRAMEWORK.delegationManager,
    members: owners.map((m) => ({ address: m.wallet, votingAccount: m.va })),
    managers: await deriveManagers(CHAIN_ID, candidates),
    questTermIds: termIds,
    ...events,
  })
    .filter((c) => c.txHash.toLowerCase() === hash.toLowerCase())
    .map((c) => [c.member, c.delegate]);
}

/**
 * Hand-built on purpose: `call` with its one execution replaced. The services
 * never build an execution above a chain's cap or a withdrawal; the
 * permission contexts (chains, signatures, args) stay the services'.
 */
const redeemAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);
function withExecution(
  call: RedeemCall,
  rewrite: (target: Address, value: bigint) => Hex,
): RedeemCall {
  const { args } = decodeFunctionData({ abi: redeemAbi, data: call.data });
  const [contexts, modes, [execution]] = args;
  // ExecutionLib.encodeSingle: target (20 bytes), value (32), callData
  const forged = rewrite(
    slice(execution, 0, 20),
    hexToBigInt(slice(execution, 20, 52)),
  );
  return {
    ...call,
    data: encodeFunctionData({
      abi: redeemAbi,
      functionName: "redeemDelegations",
      args: [contexts, modes, [forged]],
    }),
  };
}

// ------------------------------------------------------------------ manager links and publications

/** The indexer's links, and the state file's for wallets whose link is not on the graph (the stress test's). */
const linksWithState = {
  async managerLinksOf(wallet: Address) {
    const served = await links.managerLinksOf(wallet);
    const n = [...wallets.entries()].find(([, w]) =>
      isAddressEqual(w.account.address, wallet),
    )?.[0];
    const mine = n === undefined ? undefined : state.links[n];
    return mine && !served.some((l) => hashOf(l) === hashOf(mine))
      ? [...served, mine]
      : served;
  },
};

/**
 * Publishes `link` as `(wallet, has delegation manager, L)` from the wallet
 * (ADR 0053), with `(wallet, has voting account, VA)`, after the Quest
 * publisher's checks, and waits for the indexer to serve it.
 */
async function publishManagerLink(
  m: Member,
  link: SignedDelegation,
): Promise<void> {
  const publication: ManagerPublication = {
    chainId: CHAIN_ID,
    kind: "manager-link",
    from: m.wallet,
    to: m.wallet,
    delegation: link,
  };
  const check = await checkManagerPublication(client, config, publication);
  assert(
    `wallet ${m.n}: the payload is its manager link (checkManagerPublication)`,
    check.ok,
    check.ok ? "" : json(check.fault),
  );
  const verdict = await checkPublicationThroughManager(published, publication);
  assert(
    `wallet ${m.n}: the publisher's chain check passes`,
    verdict.ok,
    verdict.ok ? "" : json(verdict.fault),
  );
  if (!predicates.hasDelegationManagerId)
    throw new Error("The manifest names no has delegation manager predicate");
  if (DRY) throw new DrySkip(`wallet ${m.n}: pin and publish its manager link`);
  const prepared = await prepareManagerLinkPublication({
    client,
    pin,
    multivault: config.multivault,
    predicateId: predicates.hasDelegationManagerId,
    publication,
  });
  if (prepared.kind !== "ready")
    throw new Error(`wallet ${m.n}: ${prepared.reason}`);
  for (const [i, call] of prepared.calls.entries())
    await run.sendFromWallet(
      m.w,
      call,
      `wallet ${m.n}: publish manager link (${prepared.parts[i].kind})`,
    );
  const accountCalls = await prepareAccountLinks({
    client,
    multivault: config.multivault,
    triples: accountLinkTriples({
      predicates,
      wallet: m.wallet,
      votingAccount: m.va,
    }),
  });
  for (const call of accountCalls)
    await run.sendFromWallet(
      m.w,
      call,
      `wallet ${m.n}: (wallet, has voting account, VA)`,
    );
  note(`wallet ${m.n}: manager link triple ${prepared.tripleId}`);
  const hash = hashOf(link);
  await waitUntil(`wallet ${m.n}'s link on the indexer`, async () =>
    (await links.managerLinksOf(m.wallet)).some((l) => hashOf(l) === hash),
  );
}

/** The signer's wallet publishes a delegation or relay as `(L, delegates to, to)` (ADR 0041). */
async function publishClaim(
  by: Member,
  publication: ManagerPublication,
): Promise<Hex> {
  if (DRY)
    throw new DrySkip(`wallet ${by.n}: pin and publish a ${publication.kind}`);
  const prepared = await prepareManagerPublication({
    client,
    pin,
    multivault: config.multivault,
    predicateId: published.predicateId,
    publication,
  });
  if (prepared.kind !== "ready")
    throw new Error(`wallet ${by.n}: ${prepared.reason}`);
  for (const [i, call] of prepared.calls.entries())
    await run.sendFromWallet(
      by.w,
      call,
      `wallet ${by.n}: publish ${publication.kind} (${prepared.parts[i].kind})`,
    );
  note(
    `wallet ${by.n}: ${publication.kind} ${short(hashOf(publication.delegation))} triple ${prepared.tripleId}`,
  );
  return prepared.tripleId;
}

/**
 * Runs `planSetup`'s steps as the app does, both popup savers on (ADR 0056);
 * returns the signed manager link, if one was signed. `linkCap` is the link's
 * cap per quest: the app signs `maxUint256` (ADR 0073).
 */
async function setUp(
  m: Pick<Member, "n" | "wallet" | "w">,
  linkCap: bigint = LINK_CAP,
): Promise<SignedDelegation | null> {
  const ctx: SetupContext = {
    config,
    client,
    keys,
    links,
    fromBlock: deployBlock,
  };
  const amounts = { budget: parseEther("0.01"), float: FLOAT };
  const planned = planSetup(
    await readSetupState(ctx, m.wallet),
    DEFAULT_SETUP_OPTIONS,
    amounts,
  );
  if (planned.kind !== "steps")
    throw new Error(`Setup of wallet ${m.n} blocked: ${planned.reason}`);
  note(
    `wallet ${m.n} setup: ${planned.steps.map((s) => s.id).join(", ") || "nothing left"}`,
  );
  let signedOp: Awaited<ReturnType<typeof signAddSignerUserOp>> | null = null;
  let link: SignedDelegation | null = null;
  for (const s of planned.steps) {
    const st = await readSetupState(ctx, m.wallet);
    switch (s.id) {
      case "create-key":
        if (DRY) throw new DrySkip(`wallet ${m.n}: create the browser key`);
        await createAndKeepManagerKey(CHAIN_ID, m.wallet, keys);
        break;
      case "sign-add-signer": {
        if (!st.key) throw new Error("No key to add");
        signedOp = await signAddSignerUserOp(
          m.w,
          await buildAddSignerUserOp(client, {
            chainId: CHAIN_ID,
            manager: st.manager,
            key: st.key,
            withInitCode: s.withInitCode,
          }),
          CHAIN_ID,
        );
        break;
      }
      case "submit-add-signer":
        if (!signedOp) throw new Error("Nothing signed to submit");
        expectOk(
          await submitAddSigner({
            chainId: CHAIN_ID,
            op: signedOp,
            submitter: run.keyOf(
              await keyOf(m),
              `wallet ${m.n}: addSigner(key)`,
            ),
          }),
          "addSigner",
        );
        break;
      case "sign-manager-link":
        link = await signManagerLink(
          m.w,
          await buildManagerLink({
            config,
            wallet: m.wallet,
            capPerQuest: linkCap,
            manager: st.manager,
          }),
          CHAIN_ID,
        );
        break;
      case "forward-budget":
      case "deploy-voting-account": {
        // ADR 0065: the planner may hand these to the key, which pays from its float
        if (s.signer !== "key") {
          await run.sendFromWallet(
            m.w,
            await buildSetupCall(config, st, s.id, amounts),
            `wallet ${m.n}: ${s.id}`,
          );
          break;
        }
        const sent = await sendKeySetupCall(client, {
          call: await buildKeySetupCall(config, st, s.id, amounts),
          submitter: run.keyOf(await keyOf(m), `wallet ${m.n}: ${s.id} (key)`),
        });
        if (!sent.ok)
          throw new Error(
            `wallet ${m.n}: ${s.id} by the key failed: ${sent.message}`,
          );
        break;
      }
      default:
        await run.sendFromWallet(
          m.w,
          await buildSetupCall(config, st, s.id, amounts),
          `wallet ${m.n}: ${s.id}`,
        );
    }
  }
  return link;
}

/** The wallet's voting account runs a budget withdrawal back to the wallet, wallet-signed: the app's "withdraw budget". */
async function withdrawBudget(
  m: Member,
  amount: bigint,
  what: string,
): Promise<void> {
  const op = await signAccountUserOp(m.w, {
    chainId: CHAIN_ID,
    userOperation: await buildWithdrawBudgetUserOp(client, {
      chainId: CHAIN_ID,
      votingAccount: m.va,
      wallet: m.wallet,
      amount,
    }),
  });
  const hash = await run.sendFromWallet(
    m.w,
    buildHandleOpsCall({ userOperation: op, beneficiary: m.wallet }),
    what,
  );
  const outcome = accountOpOutcome(
    (await client.getTransactionReceipt({ hash })).logs,
    accountUserOpHash(CHAIN_ID, op),
  );
  assert(
    `${what}: the voting account's operation succeeded`,
    outcome.ok,
    outcome.ok ? "" : outcome.reason,
  );
}

// ------------------------------------------------------------------ the app's save, publisher and recovery paths (R steps)

const lower = (h: string) => h.toLowerCase();

/**
 * The browser's `fetch` of the app's relative routes, sent to the app served
 * locally against 13579 (`--app`) with the wallet cookie the browser sets on
 * connect (`bp-wallet`).
 */
function appFetch(wallet: Address): typeof fetch {
  const base = APP_URL;
  if (!base)
    throw new Error(
      "--app=<the app served locally against 13579> is required for the R steps",
    );
  const call = (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(new URL(input instanceof Request ? input.url : input, base), {
      ...init,
      headers: {
        ...Object.fromEntries(new Headers(init?.headers)),
        cookie: `bp-wallet=${wallet}`,
      },
    });
  // the publisher client only calls it, never `fetch.preconnect`
  return call as typeof fetch;
}

/**
 * The hooks' order (ADR 0027): the Quest publisher first when the manifest
 * names one. The local app runs without QUEST_PUBLISHER_WALLET, so it must
 * answer `unavailable`: the signer's wallet then publishes.
 */
async function askPublisherFirst(
  by: Pick<Member, "n" | "wallet">,
  publication: ManagerPublication,
): Promise<void> {
  if (!publisher) {
    note("the manifest names no publisher: the wallet publishes");
    return;
  }
  const asked = await askPublisher(publication, appFetch(by.wallet));
  assert(
    `wallet ${by.n}: askPublisher (payload v2, ${publication.kind}) answers unavailable (no QUEST_PUBLISHER_WALLET): the wallet publishes`,
    asked.kind === "unavailable",
    json(asked),
  );
}

type Given = CurrentDelegation & {
  delegation: SignedDelegation;
  tripleId: Hex;
};

/** The wallet's live delegations as "My delegates" reads them (`useMyDelegations`, the relays below left out). */
async function givenBy(wallet: Address): Promise<Given[]> {
  const seen = new Set<string>();
  const given: Given[] = [];
  for (const p of await listPublishedThroughManager(published, wallet)) {
    if (!p.usable || p.kind !== "delegation" || !isAddressEqual(p.from, wallet))
      continue;
    const delegation = p.chain[0];
    const terms = delegationTerms(delegation, config);
    if (!terms || seen.has(lower(delegation.hash))) continue;
    seen.add(lower(delegation.hash));
    given.push({
      hash: delegation.hash,
      delegate: p.delegate,
      domainId: terms.domainId,
      cap: terms.capPerQuest,
      delegation,
      tripleId: p.tripleId,
    });
  }
  return given;
}

type SaveRun = {
  done: number;
  signed: SignedDelegation[];
  stoppedBy: string | null;
};

/**
 * "My delegates"' save (`useMyDelegations.save`) for a wallet that carries no
 * voice: the loop check, the revocations by the key, then each new
 * delegation signed by the key and published. With `stopAfter`, the save
 * stops once that many steps landed, as a closed tab would (PR #21 review,
 * finding 5); like the hook, a stop before any step landed throws.
 */
async function saveDelegates(
  m: Member,
  {
    total,
    rows,
    current,
  }: { total: bigint; rows: DelegateRow[]; current: Given[] },
  label: string,
  stopAfter?: number,
): Promise<SaveRun> {
  const planned = planSave({ total, rows, current, voices: [], relays: [] });
  if (planned.kind === "invalid") throw new Error(planned.reason);
  const edges = await delegationEdgesThroughManager(published);
  for (const { delegate } of planned.sign)
    assert(
      `${label}: no loop through ${short(delegate)}`,
      !findCycle(edges, { from: m.wallet, to: delegate }).cycle,
    );
  const key = await keyOf(m);
  const saved: SaveRun = { done: 0, signed: [], stoppedBy: null };
  const stop = () => {
    if (stopAfter !== undefined && saved.done >= stopAfter)
      throw new Error(`the run stops the save after ${saved.done} steps`);
  };
  try {
    if (planned.revoke.length > 0) {
      for (const d of planned.revoke) {
        const revoked = await revokeDelegation(client, {
          chainId: CHAIN_ID,
          manager: m.manager.address,
          delegation: d.delegation,
          key: keyAccount(key),
          submitter: run.keyOf(key, `${label}: revoke ${short(d.hash)}`),
        });
        expectOk(revoked, "revoke");
      }
      askUnpublish(
        planned.revoke.map((d) => d.tripleId),
        appFetch(m.wallet),
      );
      saved.done += 1;
    }
    for (const s of planned.sign) {
      stop();
      const to = await activeManager({ config, client, links }, s.delegate);
      if (to.kind === "ambiguous")
        throw new Error(`${s.delegate} has two live manager links`);
      const unsigned = buildDelegation({
        config,
        managerLink: m.link,
        delegateManager: to.manager.address,
        delegateLink: to.kind === "linked" ? to.delegateLink : null,
        domainId: s.domainId,
        capPerQuest: s.cap,
      });
      const signed = await signDelegationWithKey(key, unsigned, CHAIN_ID);
      const publication: ManagerPublication = {
        chainId: CHAIN_ID,
        kind: "delegation",
        from: m.wallet,
        to: s.delegate,
        delegation: signed,
      };
      await askPublisherFirst(m, publication);
      await publishClaim(m, publication);
      saved.signed.push(signed);
      saved.done += 1;
    }
  } catch (error) {
    if (saved.done === 0 || error instanceof DrySkip) throw error;
    saved.stoppedBy = error instanceof Error ? error.message : String(error);
    note(`${label}: stopped (${saved.stoppedBy})`);
  }
  return saved;
}

/** Wallet 13 once set up (R2); a dry run stops before the steps that need it. */
const fresh = (): Member => {
  const m = members.get(FRESH);
  if (m) return m;
  throw DRY
    ? new DrySkip(`wallet ${FRESH} is set up by R2`)
    : new Error(`Wallet ${FRESH} not set up: run R2 first`);
};

// ------------------------------------------------------------------ scenarios

const ids = (r: Array<{ reason: string }>) => r.map((x) => x.reason).join();

async function main(): Promise<void> {
  await assertTestnet();
  await selfTest([...wallets.values()]);
  ({ defaultCurveId: curveId } = await client.readContract({
    address: config.multivault,
    abi: multivaultV2Abi,
    functionName: "getBondingCurveConfig",
  }));
  ({ minDeposit: VOTE } = await client.readContract({
    address: config.multivault,
    abi: multivaultV2Abi,
    functionName: "getGeneralConfig",
  }));
  for (const [name, [id, ...entries]] of Object.entries(QUESTS) as Array<
    [QuestName, readonly Hex[]]
  >) {
    // entries widen keys to string; QUESTS is keyed by QuestName
    // the entries' counter triples too: an AGAINST line needs its entry witness (C8)
    const counters = await Promise.all(entries.map(counterOf));
    const q = await readQuest(id, entries[0], [
      ...entries.slice(1),
      ...counters,
    ]);
    quests[name] = { ...q, name, entries: [id, ...entries] };
    run.log(
      `quest ${name} ${short(id)}: delegates ${iso(q.window.opensAt)} .. ${iso(q.window.closesAt)}`,
    );
  }
  if (!state.startBlock) {
    state.startBlock = await client.getBlockNumber();
    save();
  }
  for (const n of NUMBERS) await loadMember(n);
  const freshWallet = wallets.get(FRESH)?.account.address;
  if (
    freshWallet &&
    (state.links[FRESH] ||
      (await activeManager({ config, client, links }, freshWallet)).kind ===
        "linked")
  )
    await loadMember(FRESH);
  for (const m of members.values())
    run.log(
      `wallet ${m.n} ${m.wallet}: DA ${m.manager.address} v${m.manager.version}, VA ${formatEther(await balance(m.va))}`,
    );
  const { E2E, Y, Z, IMPL, GIVE } = quests;
  const at = (q: Q, i: number) => q.entries[i];

  // ---------------------------------------------------------------- A. the loop

  await step(
    "A1",
    "Max → Saulo → Zet: Zet votes, Saulo stops the relay, Saulo votes, Max revokes, Max votes his own",
    async () => {
      const [max, saulo, zet] = [M(3), M(4), M(5)];
      const mToS = keep("A1.mToS", await delegate(max, saulo));
      const sToZ = keep("A1.sToZ", await relay(saulo, mToS, zet));
      const zetChain = [sToZ, mToS, max.link];
      const sauloChain = [mToS, max.link];
      const zetVote = await voteCarried(
        "A1 Zet votes Max on E2E (3 links)",
        zet,
        E2E,
        [{ chain: zetChain, owner: max.wallet }],
      );
      expectOk(
        await revokeDelegation(client, {
          chainId: CHAIN_ID,
          manager: saulo.manager.address,
          delegation: sToZ,
          key: keyAccount(await keyOf(saulo)),
          submitter: run.keyOf(
            await keyOf(saulo),
            "A1 Saulo revokes his relay",
          ),
        }),
        "revoke",
      );
      assert("the relay is disabled", await isDisabled(client, hashOf(sToZ)));
      await expectRefused(
        "A1 Zet votes Max on Y",
        zet,
        max.wallet,
        zetChain,
        Y,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
      const sauloVote = await voteCarried(
        "A1 Saulo votes Max on Y (2 links)",
        saulo,
        Y,
        [{ chain: sauloChain, owner: max.wallet }],
      );
      expectOk(
        await revokeDelegation(client, {
          chainId: CHAIN_ID,
          manager: max.manager.address,
          delegation: mToS,
          key: keyAccount(await keyOf(max)),
          submitter: run.keyOf(await keyOf(max), "A1 Max revokes Saulo"),
        }),
        "revoke",
      );
      await expectRefused(
        "A1 Saulo votes Max on Z",
        saulo,
        max.wallet,
        sauloChain,
        Z,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
      const own = await ownVote(
        "A1 Max votes his own on IMPL",
        max,
        IMPL,
        at(IMPL, 1),
      );
      assert(
        "the resolution credits Zet on E2E",
        json(await castsIn(E2E, [max], zetVote.hash)) ===
          json([[max.wallet, zet.wallet]]),
      );
      assert(
        "the resolution credits Saulo on Y",
        json(await castsIn(Y, [max], sauloVote.hash)) ===
          json([[max.wallet, saulo.wallet]]),
      );
      assert(
        "Max’s own vote is not a delegated cast",
        (await castsIn(IMPL, [max], own)).length === 0,
      );
      assert(
        "signalCast: Zet, then Saulo",
        json([
          await castOf(max, zetVote.hash),
          await castOf(max, sauloVote.hash),
        ]) ===
          json([
            { kind: "delegated", delegate: zet.wallet },
            { kind: "delegated", delegate: saulo.wallet },
          ]),
      );
    },
  );

  await step(
    "A2",
    "after A1’s revocation, on another quest: nothing delegated passes, Max’s own vote does",
    async () => {
      const [max, saulo, zet] = [M(3), M(4), M(5)];
      const [mToS, sToZ] = [kept("A1.mToS"), kept("A1.sToZ")];
      await expectRefused(
        "A2 Zet votes Max on Z",
        zet,
        max.wallet,
        [sToZ, mToS, max.link],
        Z,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
      await expectRefused(
        "A2 Saulo votes Max on Z",
        saulo,
        max.wallet,
        [mToS, max.link],
        Z,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
      await ownVote("A2 Max votes his own on IMPL", max, IMPL, at(IMPL, 2));
    },
  );

  await step(
    "A3",
    "Max delegates to Saulo again (new salt): the new delegation votes, the old hash stays refused",
    async () => {
      const [max, saulo] = [M(3), M(4)];
      const old = kept("A1.mToS");
      const again = await delegate(max, saulo);
      assert(
        "a new salt, a new hash, not disabled",
        again.salt !== old.salt &&
          hashOf(again) !== hashOf(old) &&
          !(await isDisabled(client, hashOf(again))),
      );
      const vote = await voteCarried(
        "A3 Saulo votes Max on Z (new delegation)",
        saulo,
        Z,
        [{ chain: [again, max.link], owner: max.wallet }],
      );
      assert(
        "the resolution credits Saulo",
        json(await castsIn(Z, [max], vote.hash)) ===
          json([[max.wallet, saulo.wallet]]),
      );
      assert(
        "the old hash is still disabled",
        await isDisabled(client, hashOf(old)),
      );
      await expectRefused(
        "A3 Saulo votes Max through the old delegation on E2E",
        saulo,
        max.wallet,
        [old, max.link],
        E2E,
        "revoked",
        /^CannotUseADisabledDelegation/,
      );
    },
  );

  // ---------------------------------------------------------------- B. chain shapes

  /** A fresh chain from `owner` through `ds[0..k]`, leaf first, the owner's link last. */
  const depthChain = async (
    owner: Member,
    ds: Member[],
    k: number,
  ): Promise<SignedDelegation[]> => {
    const chain: SignedDelegation[] = [
      await delegate(owner, ds[0]),
      owner.link,
    ];
    for (let i = 1; i <= k; i++)
      chain.unshift(await relay(ds[i - 1], chain[0], ds[i]));
    return chain;
  };
  const DEPTH = [7, 8, 3, 4, 5];

  await step(
    "B1",
    "depth: Max → D1 → … → D5; each depth votes (fresh first link each), gas per depth within the per-chain limit",
    async () => {
      const owner = M(6);
      const ds = DEPTH.map(M);
      const used: bigint[] = [];
      for (let k = 0; k < 5; k++) {
        const chain = await depthChain(owner, ds, k);
        const label = `B1 depth ${k + 1} (${k + 2} links) on E2E`;
        const { hash } = await voteCarried(label, ds[k], E2E, [
          { chain, owner: owner.wallet },
        ]);
        const line = state.gas.find((g) => g.hash === hash);
        if (!line) throw new Error("No gas line");
        assert(
          `${label}: call limit 500,000 + 1,000,000`,
          BigInt(line.callLimit) === REDEEM_BASE_GAS + GAS_PER_CHAIN,
          line.callLimit,
        );
        used.push(BigInt(line.callUsed));
        if (k === 4)
          assert(
            "the resolution credits D5",
            json(await castsIn(E2E, [owner], hash)) ===
              json([[owner.wallet, ds[4].wallet]]),
          );
      }
      assert(
        "each relay deeper costs more",
        used.every((u, i) => i === 0 || u > used[i - 1]),
        used.join(" < "),
      );
      const second = M(10);
      const both = await voteCarried(
        "B1 two depth-5 chains (6 links each) in one call on Y",
        ds[4],
        Y,
        [
          { chain: await depthChain(owner, ds, 4), owner: owner.wallet },
          { chain: await depthChain(second, ds, 4), owner: second.wallet },
        ],
      );
      assert("two casts", both.planned.casts.length === 2);
      const line = state.gas.find((g) => g.hash === both.hash);
      assert(
        "call limit 500,000 + 2 × 1,000,000",
        !!line &&
          BigInt(line.callLimit) === REDEEM_BASE_GAS + 2n * GAS_PER_CHAIN,
        line?.callLimit,
      );
    },
  );

  await step(
    "B2",
    "fan-out: Max delegates to Saulo, Ana and Bob; each votes the same quest within its own cap",
    async () => {
      const owner = M(7);
      const delegates = [M(3), M(4), M(5)];
      const caps = [2n * VOTE, (3n * VOTE) / 2n, 5n * VOTE];
      const amount = 3n * VOTE;
      const ds = await Promise.all(
        delegates.map((d, i) => delegate(owner, d, { capPerQuest: caps[i] })),
      );
      for (const [i, d] of delegates.entries()) {
        const { hash, planned } = await voteCarried(
          `B2 wallet ${d.n} votes wallet 7 on Y`,
          d,
          Y,
          [{ chain: [ds[i], owner.link], owner: owner.wallet }],
          [{ termId: at(Y, 1), assets: amount }],
        );
        assert(
          `B2 wallet ${d.n}: scaled to its own cap`,
          json(planned.casts.map((c) => [c.cap, c.scaled])) ===
            json([[caps[i], caps[i] < amount]]),
          json(planned.casts.map((c) => [c.cap, c.scaled])),
        );
        assert(
          `B2 wallet ${d.n}: credited`,
          json(await castsIn(Y, [owner], hash)) ===
            json([[owner.wallet, d.wallet]]),
        );
      }
      for (const [i, d] of delegates.entries()) {
        await expectRefused(
          `B2 wallet ${d.n} votes again`,
          d,
          owner.wallet,
          [ds[i], owner.link],
          Y,
          "used",
          /^DelegationAlreadyUsed/,
        );
      }
    },
  );

  await step(
    "B3",
    "fan-in: Saulo votes Max’s, Ana’s and Bob’s voices with his own in one redemption (ADR 0059)",
    async () => {
      const carrier = M(8);
      const owners = [M(3), M(6), M(7)];
      const carried = await Promise.all(
        owners.map(async (o) => ({
          chain: [await delegate(o, carrier), o.link],
          owner: o.wallet,
        })),
      );
      const terms = [at(Z, 1), at(Z, 2)];
      for (const m of [carrier, ...owners])
        await noCounterStake(m.wallet, terms);
      const planned = await planCarrierVote(
        { config, client, links: linksWithState, storage: keys },
        {
          wallet: carrier.wallet,
          questId: Z.id,
          entryOf: Z.entryOf,
          slippageBps: SLIPPAGE_BPS,
          ownEntries: terms.map((termId) => ({
            termId,
            side: "for" as const,
            amount: VOTE,
          })),
          window: Z.window,
          now: await now(),
          carried,
        },
      );
      if (planned.kind !== "manager" || !planned.call)
        throw new Error(`Carrier vote not planned: ${json(planned)}`);
      assert(
        "the own part is in the call, three voices cast",
        planned.own.kind === "in-call" &&
          planned.carried.notCast.length === 0 &&
          planned.carried.casts.length === 3,
        json(planned.carried.notCast),
      );
      assert(
        "call gas 500,000 + 4 × 1,000,000",
        planned.call.callGasLimit === REDEEM_BASE_GAS + 4n * GAS_PER_CHAIN,
      );
      const before = await Promise.all(
        owners.map((o) =>
          Promise.all([
            shares(o.wallet, terms[0]),
            shares(o.wallet, terms[1]),
            balance(o.va),
          ]),
        ),
      );
      const own = await Promise.all([
        shares(carrier.wallet, terms[0]),
        shares(carrier.wallet, terms[1]),
        balance(carrier.va),
      ]);
      const label =
        "B3 wallet 8: own vote and three carried voices on Z (4 chains)";
      const hash = expectOk(
        await castCarrierVote(client, {
          chainId: CHAIN_ID,
          plan: { ...planned, call: planned.call },
          submitter: run.keyOf(await keyOf(carrier), label),
        }),
        label,
      );
      await gasOf(label, hash);
      for (const [i, o] of owners.entries()) {
        assert(
          `wallet ${o.n}: shares on both entries, paid 2 votes`,
          (await shares(o.wallet, terms[0])) > before[i][0] &&
            (await shares(o.wallet, terms[1])) > before[i][1] &&
            (await balance(o.va)) === before[i][2] - 2n * VOTE,
        );
        assert(
          `wallet ${o.n}: signalCast credits wallet 8`,
          json(await castOf(o, hash)) ===
            json({ kind: "delegated", delegate: carrier.wallet }),
        );
      }
      assert(
        "wallet 8: its own shares on both entries, paid 2 votes",
        (await shares(carrier.wallet, terms[0])) > own[0] &&
          (await shares(carrier.wallet, terms[1])) > own[1] &&
          (await balance(carrier.va)) === own[2] - 2n * VOTE,
      );
      assert(
        "wallet 8: signalCast reads its own as own",
        json(await castOf(carrier, hash)) === json({ kind: "own" }),
      );
      const casts = await castsIn(Z, owners, hash);
      assert(
        "the resolution credits wallet 8 for each owner on both entries",
        owners.every(
          (o) =>
            casts.filter((c) => c[0] === o.wallet && c[1] === carrier.wallet)
              .length >= 1,
        ) && casts.every((c) => c[1] === carrier.wallet),
        json(casts),
      );
      assert(
        "the carrier’s own vote is not a delegated cast",
        (await castsIn(Z, [carrier], hash)).length === 0,
      );
    },
  );

  await step(
    "B4",
    "two paths from Max to Saulo: the planner offers both, each usable once per quest",
    async () => {
      const [owner, carrier, ana] = [M(5), M(6), M(7)];
      const direct = await delegate(owner, carrier);
      const toAna = await delegate(owner, ana);
      const viaAna = await relay(ana, toAna, carrier);
      const paths: CarriedChain[] = [
        { chain: [direct, owner.link], owner: owner.wallet },
        { chain: [viaAna, toAna, owner.link], owner: owner.wallet },
      ];
      const { hash, planned } = await voteCarried(
        "B4 wallet 6 votes both paths on E2E (2 + 3 links)",
        carrier,
        E2E,
        paths,
      );
      assert(
        "both chains cast",
        json(planned.casts.map((c) => c.chain.length)) === json([2, 3]),
      );
      assert(
        "the resolution credits wallet 6 twice",
        json(await castsIn(E2E, [owner], hash)) ===
          json([
            [owner.wallet, carrier.wallet],
            [owner.wallet, carrier.wallet],
          ]),
      );
      const again = await plan(carrier, E2E, paths);
      assert(
        "again: both used",
        again.call === null && ids(again.notCast) === "used,used",
        json(again.notCast),
      );
      await expectRefused(
        "B4 the direct path again",
        carrier,
        owner.wallet,
        paths[0].chain,
        E2E,
        "used",
        /^DelegationAlreadyUsed/,
      );
      await expectRefused(
        "B4 the path through Ana again",
        carrier,
        owner.wallet,
        paths[1].chain,
        E2E,
        "used",
        /^DelegationAlreadyUsed/,
      );
    },
  );

  await step(
    "B5",
    "cycle: Max → Saulo → Max’s DA is redeemable, lands on Max’s wallet, cycles.ts flags it",
    async () => {
      const [owner, carrier] = [M(4), M(8)];
      const toSaulo = await delegate(owner, carrier);
      const cycle = findCycle([{ from: owner.wallet, to: carrier.wallet }], {
        from: carrier.wallet,
        to: owner.wallet,
      });
      assert(
        "findCycle flags the relay back",
        json(cycle) ===
          json({
            cycle: true,
            path: [carrier.wallet, owner.wallet, carrier.wallet],
          }),
        json(cycle),
      );
      const back = await relay(carrier, toSaulo, owner);
      const chain = [back, toSaulo, owner.link];
      const planned = await plan(owner, Y, [{ chain, owner: owner.wallet }]);
      assert(
        "the planner leaves it out (own-voice)",
        planned.call === null && ids(planned.notCast) === "own-voice",
        json(planned.notCast),
      );
      await noCounterStake(owner.wallet, [at(Y, 1)]);
      const [before, budget] = await Promise.all([
        shares(owner.wallet, at(Y, 1)),
        balance(owner.va),
      ]);
      const label = "B5 wallet 4’s DA v2 redeems the cycle on Y (3 links)";
      const hash = expectOk(
        await redeem(owner, forcedCall(owner.wallet, chain, Y), label),
        label,
      );
      await gasOf(label, hash);
      assert(
        "shares on wallet 4, its VA paid",
        (await shares(owner.wallet, at(Y, 1))) > before &&
          (await balance(owner.va)) === budget - VOTE,
      );
      assert(
        "signalCast reads it as own",
        json(await castOf(owner, hash)) === json({ kind: "own" }),
      );
      assert(
        "no delegated cast",
        (await castsIn(Y, [owner], hash)).length === 0,
      );
      await expectRefused(
        "B5 wallet 8 votes wallet 4 on Y",
        carrier,
        owner.wallet,
        [toSaulo, owner.link],
        Y,
        "used",
        /^DelegationAlreadyUsed/,
      );
    },
  );

  await step(
    "B6",
    "one delegation on two quests: used once on each",
    async () => {
      const [owner, carrier] = [M(3), M(6)];
      const chain = [await delegate(owner, carrier), owner.link];
      for (const q of [E2E, Z]) {
        const { hash } = await voteCarried(
          `B6 wallet 6 votes wallet 3 on ${q.name}`,
          carrier,
          q,
          [{ chain, owner: owner.wallet }],
          [{ termId: at(q, 2), assets: VOTE }],
        );
        assert(
          `credited on ${q.name}`,
          json(await castsIn(q, [owner], hash)) ===
            json([[owner.wallet, carrier.wallet]]),
        );
      }
      for (const q of [E2E, Z])
        await expectRefused(
          `B6 again on ${q.name}`,
          carrier,
          owner.wallet,
          chain,
          q,
          "used",
          /^DelegationAlreadyUsed/,
          { termId: at(q, 2) },
        );
    },
  );

  // ---------------------------------------------------------------- C. rules of the enforcer

  await step(
    "C1",
    "the same delegation voted twice on one quest: the second is refused by the use flag",
    async () => {
      const [max, saulo] = [M(3), M(4)];
      const mToS = await delegate(max, saulo);
      const { hash } = await voteCarried(
        "C1 Saulo votes Max on E2E",
        saulo,
        E2E,
        [{ chain: [mToS, max.link], owner: max.wallet }],
        [{ termId: at(E2E, 2), assets: VOTE }],
      );
      assert(
        "the flag is set",
        json(
          await readUsedFlags(client, {
            config,
            questId: E2E.id,
            hashes: [hashOf(mToS)],
          }),
        ) === json({ [hashOf(mToS)]: true }),
      );
      assert(
        "signalCast credits Saulo",
        json(await castOf(max, hash)) ===
          json({ kind: "delegated", delegate: saulo.wallet }),
      );
      const r = await expectRefused(
        "C1 Saulo votes again",
        saulo,
        max.wallet,
        [mToS, max.link],
        E2E,
        "used",
        `DelegationAlreadyUsed(${hashOf(mToS)}, ${E2E.id})`,
        { termId: at(E2E, 2) },
      );
      assert(
        "the app’s message",
        !r.ok &&
          "message" in r &&
          r.message === "This delegation was already used on this quest.",
        !r.ok && "message" in r ? r.message : "",
      );
    },
  );

  await step(
    "C2",
    "race: Saulo votes Max’s voice, then Zet through Saulo’s relay on the same quest is refused",
    async () => {
      const [max, saulo, zet] = [M(3), M(4), M(5)];
      const mToS = await delegate(max, saulo);
      const sToZ = await relay(saulo, mToS, zet);
      await voteCarried(
        "C2 Saulo votes Max on Y",
        saulo,
        Y,
        [{ chain: [mToS, max.link], owner: max.wallet }],
        [{ termId: at(Y, 2), assets: VOTE }],
      );
      const flags = await readUsedFlags(client, {
        config,
        questId: Y.id,
        hashes: [hashOf(sToZ), hashOf(mToS)],
      });
      assert(
        "the relay is unused, the first DA-signed link is",
        json(flags) === json({ [hashOf(sToZ)]: false, [hashOf(mToS)]: true }),
        json(flags),
      );
      await expectRefused(
        "C2 Zet through the relay",
        zet,
        max.wallet,
        [sToZ, mToS, max.link],
        Y,
        "used",
        `DelegationAlreadyUsed(${hashOf(mToS)}, ${Y.id})`,
        { termId: at(Y, 2) },
      );
    },
  );

  /** Hand-built on purpose: the execution one wei above what the services built. */
  const aboveBy =
    (owner: Address, termId: Hex) => (target: Address, value: bigint) =>
      encodeSingleExecution({
        target,
        value: value + 1n,
        callData: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "depositBatch",
          args: [owner, [termId], [curveId], [value + 1n], [0n]],
        }),
      });

  await step(
    "C3",
    "cap: above the cap refused, exactly at the cap passes, a relay’s lower cap holds",
    async () => {
      const [max, saulo, zet] = [M(3), M(4), M(5)];
      const CAP = 2n * VOTE;
      const RELAY_CAP = (3n * VOTE) / 2n;
      const mToS = await delegate(max, saulo, { capPerQuest: CAP });
      const chain = [mToS, max.link];
      const scaled = await plan(
        saulo,
        Y,
        [{ chain, owner: max.wallet }],
        [{ termId: at(Y, 1), assets: CAP + VOTE }],
      );
      assert(
        "above: the planner scales to the cap",
        json(
          scaled.casts.map((c) => [c.scaled, c.cap, c.deposits[0].assets]),
        ) === json([[true, CAP, CAP]]),
      );
      let built = true;
      try {
        forcedCall(max.wallet, chain, Y, at(Y, 1), CAP + 1n);
      } catch (e) {
        built = !(e instanceof Error && e.message.includes("cap per quest"));
      }
      assert("above: the services refuse to build it", !built);
      const r = await expectRefused(
        "C3 one wei above the cap",
        saulo,
        max.wallet,
        chain,
        Y,
        null,
        `CapExceeded(${CAP + 1n}, ${CAP})`,
        {
          call: withExecution(
            forcedCall(max.wallet, chain, Y, at(Y, 1), CAP),
            aboveBy(max.wallet, at(Y, 1)),
          ),
        },
      );
      note(!r.ok && "message" in r ? `message: ${r.message}` : "");
      const atCap = await voteCarried(
        "C3 Saulo votes Max at the cap on E2E",
        saulo,
        E2E,
        [{ chain, owner: max.wallet }],
        [{ termId: at(E2E, 1), assets: CAP }],
      );
      assert(
        "at: not scaled",
        json(
          atCap.planned.casts.map((c) => [c.scaled, c.deposits[0].assets]),
        ) === json([[false, CAP]]),
      );
      const sToZ = await relay(saulo, mToS, zet, { capPerQuest: RELAY_CAP });
      const relayed = [sToZ, mToS, max.link];
      await expectRefused(
        "C3 one wei above the relay’s cap",
        zet,
        max.wallet,
        relayed,
        Z,
        null,
        `CapExceeded(${RELAY_CAP + 1n}, ${RELAY_CAP})`,
        {
          call: withExecution(
            forcedCall(max.wallet, relayed, Z, at(Z, 1), RELAY_CAP),
            aboveBy(max.wallet, at(Z, 1)),
          ),
        },
      );
      const zetCast = await voteCarried(
        "C3 Zet votes Max through the relay at its cap on Z",
        zet,
        Z,
        [{ chain: relayed, owner: max.wallet }],
        [{ termId: at(Z, 1), assets: CAP }],
      );
      assert(
        "the relay’s lower cap holds",
        json(
          zetCast.planned.casts.map((c) => [
            c.scaled,
            c.cap,
            c.deposits[0].assets,
          ]),
        ) === json([[true, RELAY_CAP, RELAY_CAP]]),
      );
    },
  );

  await step(
    "C4",
    "domain: a quest-scoped delegation elsewhere, a narrowed relay elsewhere, a forged widening relay: all refused",
    async () => {
      const [max, saulo, zet] = [M(3), M(4), M(5)];
      const refusedOnZ = (
        label: string,
        carrier: Member,
        chain: SignedDelegation[],
      ) =>
        expectRefused(
          label,
          carrier,
          max.wallet,
          chain,
          Z,
          "out-of-domain",
          `QuestNotInDomain(${Z.id}, ${Y.id})`,
          { termId: at(Z, 2) },
        );
      const scoped = await delegate(max, saulo, { domainId: Y.id });
      await voteCarried(
        "C4 Saulo votes Max on the delegation’s quest Y",
        saulo,
        Y,
        [{ chain: [scoped, max.link], owner: max.wallet }],
        [{ termId: at(Y, 2), assets: VOTE }],
      );
      await refusedOnZ("C4 the Y-scoped delegation on Z", saulo, [
        scoped,
        max.link,
      ]);
      const wide = await delegate(max, saulo);
      const narrowed = await relay(saulo, wide, zet, { domainId: Y.id });
      await refusedOnZ("C4 a relay narrowed to Y, on Z", zet, [
        narrowed,
        wide,
        max.link,
      ]);
      // the services refuse to widen a scoped parent: built by hand (terms rewritten), signed by Saulo's key
      const scopedAgain = await delegate(max, saulo, { domainId: Y.id });
      let refusedToBuild = false;
      try {
        buildRelay({
          config,
          parent: scopedAgain,
          carrierManager: saulo.manager.address,
          nextManager: zet.manager.address,
          delegateLink: null,
          domainId: config.collectionId,
        });
      } catch (e) {
        refusedToBuild =
          e instanceof Error && e.message.includes("narrows the collection");
      }
      assert("buildRelay refuses to widen", refusedToBuild);
      const honest = buildRelay({
        config,
        parent: scopedAgain,
        carrierManager: saulo.manager.address,
        nextManager: zet.manager.address,
        delegateLink: null,
      });
      const widened = await signDelegationWithKey(
        await keyOf(saulo),
        {
          ...honest,
          caveats: honest.caveats.map((c) =>
            isAddressEqual(c.enforcer, config.enforcer)
              ? {
                  ...c,
                  terms: encodeLinkedTerms({
                    wallet: max.wallet,
                    domainId: config.collectionId,
                    capPerQuest: 3n * VOTE,
                    manager: "0x0000000000000000000000000000000000000000",
                    delegateLink: `0x${"00".repeat(32)}`,
                  }),
                }
              : c,
          ),
        },
        CHAIN_ID,
      );
      await refusedOnZ(
        "C4 a forged relay widening Y to the collection, on Z",
        zet,
        [widened, scopedAgain, max.link],
      );
    },
  );

  await step(
    "C5",
    "window: refused before (IMPL) and after (GIVE) the delegates’ window, passes inside (Y); own votes pass outside",
    async () => {
      const [max, saulo] = [M(3), M(4)];
      const mToS = await delegate(max, saulo);
      const chain = [mToS, max.link];
      const t = await now();
      assert(
        "IMPL’s window is not open yet, GIVE’s is closed, Y’s is open",
        t < IMPL.window.opensAt &&
          t > GIVE.window.closesAt &&
          t >= Y.window.opensAt &&
          t <= Y.window.closesAt,
        iso(t),
      );
      const before = await expectRefused(
        "C5 Saulo votes Max on IMPL (before)",
        saulo,
        max.wallet,
        chain,
        IMPL,
        "window-not-open",
        /^OutsideDelegationWindow\(/,
        { termId: at(IMPL, 3) },
      );
      note(
        !before.ok && "message" in before
          ? `before: ${before.reason} — ${before.message}`
          : "",
      );
      const after = await expectRefused(
        "C5 Saulo votes Max on GIVE (after)",
        saulo,
        max.wallet,
        chain,
        GIVE,
        "window-closed",
        /^OutsideDelegationWindow\(/,
        { termId: at(GIVE, 2) },
      );
      note(
        !after.ok && "message" in after
          ? `after: ${after.reason} — ${after.message}`
          : "",
      );
      await voteCarried(
        "C5 Saulo votes Max on Y (inside)",
        saulo,
        Y,
        [{ chain, owner: max.wallet }],
        [{ termId: at(Y, 1), assets: VOTE }],
      );
      await ownVote(
        "C5 Max votes his own on IMPL (before its window)",
        max,
        IMPL,
        at(IMPL, 3),
      );
      await ownVote(
        "C5 Max votes his own on GIVE (after its window)",
        max,
        GIVE,
        at(GIVE, 2),
      );
      note(
        "the first and last second of the window cannot be hit on a live chain: the fork suite (scenarios-rules C5) is the only evidence for them",
      );
    },
  );

  await step(
    "C6",
    "expiry: a delegation expiring minutes ahead votes before, then it and a relay below it are refused",
    async () => {
      const [max, saulo, zet] = [M(3), M(4), M(5)];
      const expiresAt = (await now()) + 240n;
      const expiring = await delegate(max, saulo, { expiresAt });
      const below = await relay(saulo, expiring, zet);
      await voteCarried(
        "C6 Saulo votes Max on Y before the expiry",
        saulo,
        Y,
        [{ chain: [expiring, max.link], owner: max.wallet }],
        [{ termId: at(Y, 2), assets: VOTE }],
      );
      note(`expires at ${iso(expiresAt)}; waiting for a block past it`);
      // TimestampEnforcer: valid while block.timestamp < expiresAt
      await waitUntil(
        "a block at the expiry",
        async () => (await now()) >= expiresAt + 5n,
        900_000,
      );
      for (const [label, carrier, chain] of [
        ["C6 Saulo after the expiry, on Z", saulo, [expiring, max.link]],
        [
          "C6 Zet through the relay below it, on Z",
          zet,
          [below, expiring, max.link],
        ],
      ] as const) {
        const r = await expectRefused(
          label,
          carrier,
          max.wallet,
          [...chain],
          Z,
          "expired",
          "TimestampEnforcer:expired-delegation",
          { termId: at(Z, 2) },
        );
        assert(
          `${label}: the app’s message`,
          !r.ok &&
            "message" in r &&
            r.message === "This delegation has expired.",
        );
      }
    },
  );

  await step(
    "C7",
    "budget: a voting account holding less than the vote: the carried vote is cut, the own vote falls back to the wallet",
    async () => {
      const [max, saulo] = [M(3), M(4)];
      const vote = 2n * VOTE;
      const low = (3n * VOTE) / 2n;
      const budget = await balance(max.va);
      state.facts["C7.budget"] = budget.toString();
      save();
      try {
        await withdrawBudget(
          max,
          budget - low,
          "C7 wallet 3 withdraws its budget down to 1.5 votes",
        );
        assert(
          "the voting account holds less than the vote",
          (await balance(max.va)) === low,
        );
        const own = await planOwnVote(
          { config, client, links: linksWithState, storage: keys },
          {
            wallet: max.wallet,
            questId: IMPL.id,
            entryOf: IMPL.entryOf,
            slippageBps: SLIPPAGE_BPS,
            entries: [{ termId: at(IMPL, 4), side: "for", amount: vote }],
          },
        );
        assert(
          "the own vote falls back to the wallet (budget-low)",
          own.kind === "wallet" &&
            own.reason === "budget-low" &&
            own.need === vote &&
            own.have === low,
          json(own),
        );
        if (own.kind !== "wallet") throw new Error("Not the wallet fallback");
        await walletVote(
          "C7 wallet 3 votes its own from the wallet on IMPL",
          max,
          own,
        );
        assert("the voting account untouched", (await balance(max.va)) === low);
        const mToS = await delegate(max, saulo);
        const chain = [mToS, max.link];
        const cut = await plan(
          saulo,
          Y,
          [{ chain, owner: max.wallet }],
          [{ termId: at(Y, 1), assets: vote }],
        );
        assert(
          "the carried vote is cut to the budget",
          json(
            cut.casts.map((c) => [c.scaled, c.balance, c.deposits[0].assets]),
          ) === json([[true, low, low]]),
          json(
            cut.casts.map((c) => [c.scaled, c.balance, c.deposits[0].assets]),
          ),
        );
        const r = await redeem(
          saulo,
          forcedCall(max.wallet, chain, Y, at(Y, 1), vote),
          "C7 above the budget",
        );
        assert(
          "more than the budget: refused budget-low, nothing sent",
          json(r) ===
            json({
              ok: false,
              reason: "budget-low",
              message: BUDGET_SHORT_MESSAGE,
              votingAccount: max.va,
              need: vote,
              have: low,
              hash: null,
            }),
          json(r),
        );
        await withdrawBudget(
          max,
          low,
          "C7 wallet 3 empties its voting account",
        );
        const empty = await plan(
          saulo,
          Y,
          [{ chain, owner: max.wallet }],
          [{ termId: at(Y, 1), assets: vote }],
        );
        assert(
          "an empty voting account: the voice is left out",
          empty.call === null && ids(empty.notCast) === "empty-balance",
          json(empty.notCast),
        );
      } finally {
        const missing = budget - (await balance(max.va));
        if (missing > 0n && !DRY)
          await run.sendFromWallet(
            max.w,
            buildFundCall(max.va, missing),
            "C7 wallet 3 restores its budget",
          );
      }
      assert("the budget is restored", (await balance(max.va)) === budget);
    },
  );

  await step(
    "C8",
    "counter stake: the planner skips the delegate’s opposite side; Max’s own vote against his delegate’s side is blocked whole",
    async () => {
      const [max, saulo] = [M(3), M(4)];
      const [forA, againstA] = [at(Z, 1), await counterOf(at(Z, 1))];
      assert(
        "Max holds FOR on Z entry A",
        (await shares(max.wallet, forA)) > 0n,
      );
      const mToS = await delegate(max, saulo);
      const chain = [mToS, max.link];
      const skipped = await plan(
        saulo,
        Z,
        [{ chain, owner: max.wallet }],
        [{ termId: againstA, assets: VOTE }],
      );
      assert(
        "the planner skips AGAINST A (holds-other-side)",
        skipped.call === null &&
          ids(skipped.notCast) === "holds-other-side" &&
          skipped.dropped.length === 1 &&
          skipped.dropped[0].holds === "for",
        json(skipped),
      );
      // the one deposit on an other side tried: refused by the vault, nothing lands
      await expectRefused(
        "C8 forced AGAINST A",
        saulo,
        max.wallet,
        chain,
        Z,
        null,
        "MultiVault_HasCounterStake",
        { termId: againstA },
      );
      assert(
        "the flag is not spent",
        json(
          await readUsedFlags(client, {
            config,
            questId: Z.id,
            hashes: [hashOf(mToS)],
          }),
        ) === json({ [hashOf(mToS)]: false }),
      );
      await voteCarried(
        "C8 Saulo votes Max FOR Z entry B",
        saulo,
        Z,
        [{ chain, owner: max.wallet }],
        [{ termId: at(Z, 2), assets: VOTE }],
      );
      const againstB = await counterOf(at(Z, 2));
      const forABefore = await shares(max.wallet, forA);
      const own = await planOwnVote(
        { config, client, links: linksWithState, storage: keys },
        {
          wallet: max.wallet,
          questId: Z.id,
          entryOf: Z.entryOf,
          slippageBps: SLIPPAGE_BPS,
          entries: [
            { termId: againstB, side: "against", amount: VOTE },
            { termId: forA, side: "for", amount: VOTE },
          ],
        },
      );
      assert(
        "the own vote is blocked whole (ADR 0052)",
        own.kind === "blocked" &&
          own.blocked.length === 1 &&
          own.blocked[0].termId === againstB &&
          own.blocked[0].reason === "holds-other-side",
        json(own),
      );
      assert(
        "nothing moved",
        (await shares(max.wallet, forA)) === forABefore &&
          (await shares(max.wallet, againstB)) === 0n &&
          (await shares(max.wallet, againstA)) === 0n,
      );
    },
  );

  await step(
    "C9",
    "deposits only: a chain whose execution withdraws is refused, delegated or own",
    async () => {
      const [max, saulo] = [M(3), M(4)];
      const term = at(E2E, 1);
      const held = await shares(max.wallet, term);
      assert("Max holds a position to withdraw", held > 0n);
      // hand-built on purpose: the services never build a withdrawal through a chain
      const toRedeem = (batch: boolean) => (target: Address) =>
        encodeSingleExecution({
          target,
          value: 0n,
          callData: batch
            ? encodeFunctionData({
                abi: multivaultV2Abi,
                functionName: "redeemBatch",
                args: [max.wallet, [term], [curveId], [held], [0n]],
              })
            : encodeFunctionData({
                abi: multivaultV2Abi,
                functionName: "redeem",
                args: [max.wallet, term, curveId, held, 0n],
              }),
        });
      const mToS = await delegate(max, saulo);
      for (const batch of [false, true]) {
        const r = await expectRefused(
          `C9 Saulo withdraws Max’s position (${batch ? "redeemBatch" : "redeem"})`,
          saulo,
          max.wallet,
          [mToS, max.link],
          E2E,
          null,
          `DelegateCannotRedeem(${saulo.manager.address}, ${max.wallet})`,
          {
            termId: term,
            call: withExecution(
              forcedCall(max.wallet, [mToS, max.link], E2E, term),
              toRedeem(batch),
            ),
          },
        );
        if (!batch)
          note(!r.ok && "message" in r ? `message: ${r.message}` : "");
      }
      await expectRefused(
        "C9 Max’s own DA withdraws through the manager link",
        max,
        max.wallet,
        [max.link],
        E2E,
        null,
        `DelegateCannotRedeem(${max.manager.address}, ${max.wallet})`,
        {
          termId: term,
          call: withExecution(
            ownCall(max.wallet, max.link, E2E, term),
            toRedeem(false),
          ),
        },
      );
      assert(
        "the position is whole",
        (await shares(max.wallet, term)) === held,
      );
    },
  );

  // ---------------------------------------------------------------- D. revocations and keys

  await step(
    "D1",
    "the middle relay of a depth-5 chain is revoked: below it refused, above it passes",
    async () => {
      const owner = M(6);
      const ds = DEPTH.map(M);
      const relays: SignedDelegation[] = [await delegate(owner, ds[0])];
      for (let i = 1; i < ds.length; i++)
        relays.push(await relay(ds[i - 1], relays[i - 1], ds[i]));
      const chainOf = (i: number) => [
        ...relays.slice(0, i + 1).reverse(),
        owner.link,
      ];
      const k1 = await keyOf(ds[1]);
      const revoked = expectOk(
        await revokeDelegation(client, {
          chainId: CHAIN_ID,
          manager: ds[1].manager.address,
          delegation: relays[2],
          key: keyAccount(k1),
          submitter: run.keyOf(k1, "D1 D2 revokes its relay to D3"),
        }),
        "revoke",
      );
      await gasOf("D1 D2 revokes its relay to D3", revoked);
      for (const i of [2, 3, 4]) {
        const verdict = await verifyManagerChain(client, chainOf(i), {
          redeemer: ds[i].manager.address,
          config,
        });
        assert(
          `D${i + 1}: verifyManagerChain names the disabled link`,
          !verdict.ok &&
            verdict.fault.kind === "disabled" &&
            "index" in verdict.fault &&
            verdict.fault.index === i - 2,
          json(verdict),
        );
        await expectRefused(
          `D1 D${i + 1} votes`,
          ds[i],
          owner.wallet,
          chainOf(i),
          Z,
          "revoked",
          "CannotUseADisabledDelegation",
        );
      }
      await voteCarried(
        "D1 D2 votes above the revoked relay on Z (3 links)",
        ds[1],
        Z,
        [{ chain: chainOf(1), owner: owner.wallet }],
      );
    },
  );

  await step(
    "D2",
    "wallet 9 disables its manager link: every chain through it refused, its own vote by the DA refused, the wallet still votes",
    async () => {
      const [w9, saulo] = [M(9), M(4)];
      if (
        (await activeManager({ config, client, links }, w9.wallet)).kind ===
          "default" &&
        !(await isDisabled(client, hashOf(w9.link)))
      )
        await publishManagerLink(w9, w9.link);
      assert(
        "wallet 9 is linked on the indexer",
        (await activeManager({ config, client, links }, w9.wallet)).kind ===
          "linked",
      );
      const toSaulo = keep("D2.toSaulo", await delegate(w9, saulo));
      // D3's voices to wallet 9, signed while its link is live
      const mToW = keep("D3.mToW", await delegate(M(3), w9));
      keep("D3.aToW", await delegate(M(5), w9));
      keep("D3.wToZ", await relay(w9, mToW, M(8)));
      state.facts["D3.link"] = await linkOf(w9);
      save();
      const k9 = await keyOf(w9);
      const unlinked = expectOk(
        await revokeManagerLink(client, {
          chainId: CHAIN_ID,
          link: w9.link,
          wallet: w9.w,
          submitter: run.keyOf(
            k9,
            "D2 wallet 9 disables its manager link (wallet-signed)",
          ),
        }),
        "revokeManagerLink",
      );
      note(`disable: ${unlinked}`);
      assert(
        "activeManager falls back to the default",
        (await activeManager({ config, client, links }, w9.wallet)).kind ===
          "default",
      );
      await expectRefused(
        "D2 Saulo votes wallet 9 on E2E",
        saulo,
        w9.wallet,
        [toSaulo, w9.link],
        E2E,
        "revoked",
        "CannotUseADisabledDelegation",
      );
      const own = await planOwnVote(
        { config, client, links: linksWithState, storage: keys },
        {
          wallet: w9.wallet,
          questId: IMPL.id,
          entryOf: IMPL.entryOf,
          slippageBps: SLIPPAGE_BPS,
          entries: [{ termId: at(IMPL, 5), side: "for", amount: VOTE }],
        },
      );
      assert(
        "the own vote falls back to the wallet (link-disabled)",
        own.kind === "wallet" && own.reason === "link-disabled",
        json(own),
      );
      await expectRefused(
        "D2 wallet 9’s DA votes its own anyway",
        w9,
        w9.wallet,
        [w9.link],
        IMPL,
        null,
        "CannotUseADisabledDelegation",
        {
          termId: at(IMPL, 5),
          call: ownCall(w9.wallet, w9.link, IMPL, at(IMPL, 5)),
        },
      );
      if (own.kind !== "wallet") throw new Error("Not the wallet fallback");
      await walletVote(
        "D2 wallet 9 votes its own from the wallet on IMPL",
        w9,
        own,
      );
    },
  );

  await step(
    "D3",
    "wallet 9 (a delegate) disabled its manager link: every voice naming it stops with DelegateLinkDisabled (ADR 0039)",
    async () => {
      const w9 = M(9);
      const link = state.facts["D3.link"] as Hex; // written by D2 as the link's 32-byte hash
      const [mToW, aToW, wToZ] = [
        kept("D3.mToW"),
        kept("D3.aToW"),
        kept("D3.wToZ"),
      ];
      const voices = [
        {
          label: "D3 wallet 9 votes wallet 3",
          holder: w9,
          owner: M(3),
          chain: [mToW, M(3).link],
        },
        {
          label: "D3 wallet 9 votes wallet 5",
          holder: w9,
          owner: M(5),
          chain: [aToW, M(5).link],
        },
        {
          label: "D3 wallet 8 votes wallet 3 through wallet 9’s relay",
          holder: M(8),
          owner: M(3),
          chain: [wToZ, mToW, M(3).link],
        },
      ];
      for (const v of voices) {
        const verdict = await verifyManagerChain(client, v.chain, {
          redeemer: v.holder.manager.address,
          config,
        });
        assert(
          `${v.label}: verifyManagerChain names the disabled delegate link`,
          !verdict.ok && verdict.fault.kind === "delegate-link-disabled",
          json(verdict),
        );
        await expectRefused(
          v.label,
          v.holder,
          v.owner.wallet,
          v.chain,
          E2E,
          "revoked",
          `DelegateLinkDisabled(${link})`,
        );
      }
    },
  );

  await step(
    "D4",
    "Max delegates to wallet 10 before it is set up (delegate link zero); it sets up, votes; the follow re-signs with its link",
    async () => {
      const [max, s] = [M(3), M(10)];
      let mToS = state.delegations["D4.mToS"];
      if (!mToS) {
        assert(
          "wallet 10 has no live link on the indexer",
          (await activeManager({ config, client, links }, s.wallet)).kind ===
            "default",
        );
        const v1 = await deriveDelegationAccount(CHAIN_ID, s.wallet, 1);
        mToS = keep(
          "D4.mToS",
          await signDelegationWithKey(
            await keyOf(max),
            buildDelegation({
              config,
              managerLink: max.link,
              delegateManager: v1.address,
              delegateLink: null,
              domainId: config.collectionId,
              capPerQuest: 3n * VOTE,
            }),
            CHAIN_ID,
          ),
        );
      }
      const terms = decodeEnforcerTerms(mToS.caveats[0].terms);
      assert(
        "the delegation names a zero delegate link",
        terms?.kind === "linked" &&
          terms.delegateLink === `0x${"00".repeat(32)}`,
      );
      if (
        (await activeManager({ config, client, links }, s.wallet)).kind !==
        "linked"
      ) {
        // wallet 10 sets up: its DA and key are there; the plan signs and the wallet publishes its link
        const signed = await setUp(s);
        if (!signed) throw new Error("The setup signed no manager link");
        await publishManagerLink(s, signed);
        await relink(10, signed);
      }
      const s10 = M(10);
      assert(
        "wallet 10 is linked",
        (await activeManager({ config, client, links }, s10.wallet)).kind ===
          "linked",
      );
      await voteCarried(
        "D4 wallet 10 votes Max (delegate link zero) on E2E",
        s10,
        E2E,
        [{ chain: [mToS, max.link], owner: max.wallet }],
        [{ termId: at(E2E, 2), assets: VOTE }],
      );
      const ctx = { config, client, links, managerLink: max.link };
      const followPlan = await planFollow(ctx, [
        { delegation: mToS, delegateWallet: s10.wallet },
      ]);
      assert(
        "the follow plan follows",
        followPlan.map((p) => p.kind).join() === "follow",
        followPlan.map((p) => p.kind).join(),
      );
      const km = await keyOf(max);
      const [outcome] = await runFollow(ctx, followPlan, {
        key: km,
        submitter: run.keyOf(
          km,
          "D4 Max’s follow revokes the zero-link delegation",
        ),
        enabled: true,
      });
      if (outcome.kind !== "followed")
        throw new Error(`Follow did not run: ${json(outcome)}`);
      assert(
        "the zero-link delegation is disabled",
        await isDisabled(client, hashOf(mToS)),
      );
      const followed = outcome.signed;
      const followedTerms = decodeEnforcerTerms(followed.caveats[0].terms);
      assert(
        "re-signed with wallet 10’s link",
        followedTerms?.kind === "linked" &&
          followedTerms.delegateLink === (await linkOf(s10)),
      );
      assert(
        "up to date after",
        (
          await planFollow(ctx, [
            { delegation: followed, delegateWallet: s10.wallet },
          ])
        )
          .map((p) => p.kind)
          .join() === "up-to-date",
      );
      await voteCarried(
        "D4 wallet 10 votes Max (followed, linked) on Y",
        s10,
        Y,
        [{ chain: [followed, max.link], owner: max.wallet }],
        [{ termId: at(Y, 2), assets: VOTE }],
      );
    },
  );

  await step(
    "D5",
    "a lost key: the relay below the re-signed delegation still votes (same hash, ADR 0054)",
    async () => {
      const [m, s, zet] = [M(7), M(8), M(3)];
      const mToS = keep("D5.old", await delegate(m, s));
      const sToZ = keep("D5.relay", await relay(s, mToS, zet));
      const oldKey = await keyOf(m);
      state.facts["D5.oldKey"] = oldKey.address;
      save();
      await deleteManagerKey(CHAIN_ID, m.wallet, keys);
      const recoveryCtx = { config, client, keys, links: linksWithState };
      const lost = await detectRecovery(recoveryCtx, m.wallet);
      if (lost.kind !== "no-key")
        throw new Error(`Not a lost key: ${lost.kind}`);
      const listed = await listManagerKeys(client, m.manager, {
        fromBlock: deployBlock,
      });
      note(`wallet 7’s DA keys: ${listed.map((k) => k.address).join(", ")}`);
      assert(
        "the lost key is listed",
        listed.some((k) => isAddressEqual(k.address, oldKey.address)),
      );
      const newKey = await prepareNewKey(CHAIN_ID, m.wallet, keys);
      state.facts["D5.newKey"] = newKey.address;
      save();
      await run.sendFromWallet(
        m.w,
        { to: newKey.address, value: FLOAT },
        "D5 wallet 7 floats its new key",
      );
      const recovered = await recoverKey({
        ctx: recoveryCtx,
        client,
        wallet: m.w,
        state: lost,
        newKey,
        remove: listed.map((k) => k.address),
        submitter: run.keyOf(
          newKey,
          "D5 replaceSigner + removeSigner (wallet-signed)",
        ),
      });
      const hash = expectOk(recovered, "recoverKey");
      await gasOf("D5 wallet 7 replaces its lost key", hash);
      assert(
        "recovery healthy",
        (await detectRecovery(recoveryCtx, m.wallet)).kind === "healthy",
      );
      await expectRefused(
        "D5 wallet 3 votes through the relay under the old signature",
        zet,
        m.wallet,
        [sToZ, mToS, m.link],
        Z,
        null,
        "InvalidERC1271Signature",
      );
      const resignPlan = await planResign(
        { config, client },
        { manager: m.manager.address, signed: [mToS] },
      );
      assert(
        "nothing skipped",
        resignPlan.skipped.length === 0,
        json(resignPlan.skipped),
      );
      const [resigned] = await runResign(newKey, CHAIN_ID, resignPlan);
      keep("D5.resigned", resigned);
      assert(
        "same hash, new signature; the relay stands on it",
        hashOf(resigned) === hashOf(mToS) &&
          resigned.signature !== mToS.signature &&
          sToZ.authority === hashOf(resigned),
      );
      await voteCarried(
        "D5 wallet 3 votes wallet 7 through wallet 8’s relay below the re-signed delegation on Z",
        zet,
        Z,
        [{ chain: [sToZ, resigned, m.link], owner: m.wallet }],
      );
    },
  );

  await step(
    "D6",
    "a copied key signs Max → Pirate; Max recovers and ticks only Saulo: Pirate stays void, Saulo’s re-signed votes (ADR 0057)",
    async () => {
      const [m, s, p] = [M(6), M(5), M(4)];
      const copied = await keyOf(m);
      const mToS = await delegate(m, s);
      // the thief's copy of wallet 6's key signs a delegation of its voice to wallet 4
      const mToP = await delegate(m, p);
      await deleteManagerKey(CHAIN_ID, m.wallet, keys);
      const recoveryCtx = { config, client, keys, links: linksWithState };
      const lost = await detectRecovery(recoveryCtx, m.wallet);
      if (lost.kind !== "no-key")
        throw new Error(`Not recoverable: ${lost.kind}`);
      const listed = await listManagerKeys(client, m.manager, {
        fromBlock: deployBlock,
      });
      assert(
        "the copied key is listed",
        listed.some((k) => isAddressEqual(k.address, copied.address)),
        listed.map((k) => k.address).join(),
      );
      const newKey = await prepareNewKey(CHAIN_ID, m.wallet, keys);
      await run.sendFromWallet(
        m.w,
        { to: newKey.address, value: FLOAT },
        "D6 wallet 6 floats its new key",
      );
      const hash = expectOk(
        await recoverKey({
          ctx: recoveryCtx,
          client,
          wallet: m.w,
          state: lost,
          newKey,
          remove: listed.map((k) => k.address),
          submitter: run.keyOf(
            newKey,
            "D6 wallet 6 removes the copied key (wallet-signed)",
          ),
        }),
        "recoverKey",
      );
      await gasOf("D6 wallet 6 removes the copied key", hash);
      const resignPlan = await planResign(
        { config, client },
        { manager: m.manager.address, signed: [mToS, mToP] },
      );
      assert(
        "both are listed for re-signing",
        json(resignPlan.replacements.map((r) => r.old.hash)) ===
          json([mToS.hash, mToP.hash]),
      );
      const [resigned] = await runResign(newKey, CHAIN_ID, {
        replacements: resignPlan.replacements.filter(
          (r) => r.old.hash === mToS.hash,
        ),
      });
      const pirate = await verifyManagerChain(client, [mToP, m.link], {
        redeemer: p.manager.address,
        config,
      });
      assert(
        "Pirate’s chain: bad signature",
        !pirate.ok && pirate.fault.kind === "bad-signature",
        json(pirate),
      );
      await expectRefused(
        "D6 Pirate votes wallet 6",
        p,
        m.wallet,
        [mToP, m.link],
        E2E,
        null,
        "InvalidERC1271Signature",
        { termId: at(E2E, 2) },
      );
      const saulo = await verifyManagerChain(client, [resigned, m.link], {
        redeemer: s.manager.address,
        config,
      });
      assert("Saulo’s re-signed chain verifies", saulo.ok, json(saulo));
      await voteCarried(
        "D6 wallet 5 votes wallet 6 (re-signed) on E2E",
        s,
        E2E,
        [{ chain: [resigned, m.link], owner: m.wallet }],
        [{ termId: at(E2E, 2), assets: VOTE }],
      );
    },
  );

  await step(
    "D7",
    "wallet 2’s key takes its DA v2 over; it disables the link and moves to DA v3; the thief votes nothing, wallet 8’s delegation follows to v3 and votes",
    async () => {
      let m = M(2);
      const ana = M(8);
      if (m.manager.version === 2) {
        if (
          (await activeManager({ config, client, links }, m.wallet)).kind !==
            "linked" &&
          !(await isDisabled(client, hashOf(m.link)))
        )
          await publishManagerLink(m, m.link);
        const active = await activeManager({ config, client, links }, m.wallet);
        assert(
          "wallet 2 is linked to DA v2 on the indexer",
          active.kind === "linked" && active.manager.version === 2,
          active.kind,
        );
        const aToM = keep("D7.aToM", await delegate(ana, m));
        state.facts["D7.v2link"] = await linkOf(m);
        const thief = await keyOf(m);
        state.facts["D7.thief"] = thief.address;
        save();
        if (
          (
            await readManagerState(client, {
              dm: m.manager.address,
              wallet: m.wallet,
            })
          ).walletIsSigner
        ) {
          const takeOver = await buildUserOp(client, {
            chainId: CHAIN_ID,
            sender: m.manager.address,
            callData: removeSignerCallData(m.wallet),
            callGasLimit: 300_000n,
          });
          expectOk(
            await runUserOp({
              chainId: CHAIN_ID,
              op: takeOver,
              sign: (op) => signUserOpWithKey(client, keyAccount(thief), op),
              submitter: run.keyOf(
                thief,
                "D7 the key removes wallet 2 from its DA v2",
              ),
            }),
            "take over",
          );
        }
        const recoveryCtx = { config, client, keys, links };
        const detected = await detectRecovery(recoveryCtx, m.wallet);
        assert(
          "detectRecovery: taken over",
          detected.kind === "taken-over",
          detected.kind,
        );
        const setup = planSetup(
          await readSetupState(
            { config, client, keys, links, fromBlock: deployBlock },
            m.wallet,
          ),
          DEFAULT_SETUP_OPTIONS,
        );
        assert(
          "the setup is blocked (manager-taken-over)",
          json(setup) ===
            json({ kind: "blocked", reason: "manager-taken-over" }),
          json(setup),
        );
        expectOk(
          await revokeManagerLink(client, {
            chainId: CHAIN_ID,
            link: m.link,
            wallet: m.w,
            submitter: run.walletOf(
              m.w,
              "D7 wallet 2 disables its v2 link (wallet-signed, wallet-sent)",
            ),
          }),
          "revokeManagerLink",
        );
        await expectRefused(
          "D7 the thief votes wallet 2’s own",
          m,
          m.wallet,
          [m.link],
          E2E,
          null,
          "CannotUseADisabledDelegation",
          { key: thief, call: ownCall(m.wallet, m.link, E2E) },
        );
        await expectRefused(
          "D7 the thief votes wallet 8’s voice",
          m,
          ana.wallet,
          [aToM, ana.link],
          E2E,
          null,
          `DelegateLinkDisabled(${state.facts["D7.v2link"]})`,
          { key: thief },
        );
        // DA v3: deployed by the wallet, a new key added, a new link signed and published (ADR 0036)
        const v3 = await deriveDelegationAccount(CHAIN_ID, m.wallet, 3);
        if (!(await client.getCode({ address: v3.address })))
          await run.sendFromWallet(
            m.w,
            buildDeployManagerCall(v3),
            "D7 wallet 2 deploys DA v3",
          );
        const newKey = createManagerKey();
        await saveManagerKey(CHAIN_ID, m.wallet, newKey, keys);
        await run.sendFromWallet(
          m.w,
          { to: newKey.address, value: FLOAT },
          "D7 wallet 2 floats its new key",
        );
        const add = await signAddSignerUserOp(
          m.w,
          await buildAddSignerUserOp(client, {
            chainId: CHAIN_ID,
            manager: v3,
            key: newKey.address,
            withInitCode: false,
          }),
          CHAIN_ID,
        );
        expectOk(
          await submitAddSigner({
            chainId: CHAIN_ID,
            op: add,
            submitter: run.keyOf(newKey, "D7 addSigner(new key) on DA v3"),
          }),
          "addSigner",
        );
        const linkV3 = await signManagerLink(
          m.w,
          await buildManagerLink({
            config,
            wallet: m.wallet,
            capPerQuest: LINK_CAP,
            manager: v3,
          }),
          CHAIN_ID,
        );
        m = await relink(2, linkV3);
      }
      if (
        (await activeManager({ config, client, links }, m.wallet)).kind !==
        "linked"
      )
        await publishManagerLink(m, m.link);
      const active = await activeManager({ config, client, links }, m.wallet);
      assert(
        "wallet 2’s active delegation account is DA v3",
        active.kind === "linked" && active.manager.version === 3,
        active.kind,
      );
      const aToM = kept("D7.aToM");
      const ctx = { config, client, links, managerLink: ana.link };
      const followPlan = await planFollow(ctx, [
        { delegation: aToM, delegateWallet: m.wallet },
      ]);
      assert(
        "wallet 8’s follow plan follows",
        followPlan.map((p) => p.kind).join() === "follow",
        followPlan.map((p) => p.kind).join(),
      );
      const ka = await keyOf(ana);
      const [outcome] = await runFollow(ctx, followPlan, {
        key: ka,
        submitter: run.keyOf(
          ka,
          "D7 wallet 8 follows: revokes its delegation to v2",
        ),
        enabled: true,
      });
      if (outcome.kind !== "followed")
        throw new Error(`Follow did not run: ${json(outcome)}`);
      assert(
        "the old delegation is disabled, the new one names DA v3",
        (await isDisabled(client, hashOf(aToM))) &&
          isAddressEqual(outcome.signed.delegate, m.manager.address),
      );
      const { hash } = await voteCarried(
        "D7 wallet 2’s DA v3 votes wallet 8 (followed) on E2E",
        m,
        E2E,
        [{ chain: [outcome.signed, ana.link], owner: ana.wallet }],
      );
      state.facts["D7.voteHash"] = hash;
      save();
    },
  );

  await step(
    "D8",
    "two live manager links (wallet 10): activeManager ambiguous, the setup blocked, the follow acts on nothing; the second link disabled after",
    async () => {
      const [m, ana] = [M(10), M(3)];
      assert(
        "wallet 10 starts linked (D4)",
        (await activeManager({ config, client, links }, m.wallet)).kind ===
          "linked",
      );
      const aToM = await delegate(ana, m);
      const v2 = await deriveDelegationAccount(CHAIN_ID, m.wallet, 2);
      let second = state.delegations["D8.second"];
      if (!second)
        second = keep(
          "D8.second",
          await signManagerLink(
            m.w,
            await buildManagerLink({
              config,
              wallet: m.wallet,
              capPerQuest: LINK_CAP,
              manager: v2,
            }),
            CHAIN_ID,
          ),
        );
      if (!(await isDisabled(client, hashOf(second)))) {
        await publishManagerLink(m, second);
        const active = await activeManager({ config, client, links }, m.wallet);
        assert(
          "activeManager: ambiguous",
          active.kind === "ambiguous",
          active.kind,
        );
        const setup = planSetup(
          await readSetupState(
            { config, client, keys, links, fromBlock: deployBlock },
            m.wallet,
          ),
          DEFAULT_SETUP_OPTIONS,
        );
        assert(
          "the setup is blocked (ambiguous-manager-link)",
          json(setup) ===
            json({ kind: "blocked", reason: "ambiguous-manager-link" }),
          json(setup),
        );
        const recovery = await detectRecovery(
          { config, client, keys, links },
          m.wallet,
        );
        assert(
          "recovery: ambiguous",
          recovery.kind === "ambiguous-manager-link",
          recovery.kind,
        );
        const own = await planOwnVote(
          { config, client, links, storage: keys },
          {
            wallet: m.wallet,
            questId: IMPL.id,
            entryOf: IMPL.entryOf,
            slippageBps: SLIPPAGE_BPS,
            entries: [{ termId: at(IMPL, 6), side: "for", amount: VOTE }],
          },
        );
        assert(
          "the own vote falls back to the wallet (ambiguous)",
          own.kind === "wallet" && own.reason === "ambiguous-manager-link",
          json(own),
        );
        const ctx = { config, client, links, managerLink: ana.link };
        const followPlan = await planFollow(ctx, [
          { delegation: aToM, delegateWallet: m.wallet },
        ]);
        assert(
          "the follow plan: ambiguous",
          followPlan.map((p) => p.kind).join() === "ambiguous",
          followPlan.map((p) => p.kind).join(),
        );
        const ka = await keyOf(ana);
        const nonce = await client.getTransactionCount({ address: ka.address });
        const outcomes = await runFollow(ctx, followPlan, {
          key: ka,
          submitter: run.keyOf(ka, "D8 follow"),
          enabled: true,
        });
        assert(
          "the follow acts on nothing",
          outcomes.map((o) => o.kind).join() === "unchanged" &&
            (await client.getTransactionCount({ address: ka.address })) ===
              nonce &&
            !(await isDisabled(client, hashOf(aToM))),
        );
        // cleanup: wallet 10 keeps its v1 link
        expectOk(
          await revokeManagerLink(client, {
            chainId: CHAIN_ID,
            link: second,
            wallet: m.w,
            submitter: run.keyOf(
              await keyOf(m),
              "D8 wallet 10 disables its second link (wallet-signed)",
            ),
          }),
          "revokeManagerLink",
        );
      }
      const after = await activeManager({ config, client, links }, m.wallet);
      assert(
        "wallet 10 is linked to DA v1 again",
        after.kind === "linked" && after.manager.version === 1,
        after.kind,
      );
    },
  );

  // ---------------------------------------------------------------- E. forgeries and reading

  await step(
    "E1",
    "forgeries are refused on chain or by verifyManagerChain, with the named fault",
    async () => {
      const [m, s, zet] = [M(3), M(4), M(5)];
      const mToS = keep("E.mToS", await delegate(m, s));
      const before = await shares(m.wallet, at(E2E, 1));
      const honest = buildRelay({
        config,
        parent: mToS,
        carrierManager: s.manager.address,
        nextManager: zet.manager.address,
        delegateLink: await linkOf(zet),
      });
      // a relay signed by a key that is not a signer of Saulo's DA
      const stranger = await signDelegationWithKey(
        createManagerKey(),
        honest,
        CHAIN_ID,
      );
      assert(
        "a stranger’s relay: bad-signature",
        json(
          await verifyManagerChain(client, [stranger, mToS, m.link], {
            redeemer: zet.manager.address,
            config,
          }),
        ) === json({ ok: false, fault: { kind: "bad-signature", index: 0 } }),
      );
      await expectRefused(
        "E1 Zet redeems the stranger’s relay",
        zet,
        m.wallet,
        [stranger, mToS, m.link],
        E2E,
        null,
        "InvalidERC1271Signature",
      );
      // a manager link whose delegator is the wallet, not its voting account (the services build only the VA's): signed by wallet 3, never sent
      const unsigned = await buildManagerLink({
        config,
        wallet: m.wallet,
        capPerQuest: LINK_CAP,
        manager: m.manager,
      });
      const fromWallet = await signDelegation(
        m.w,
        { ...unsigned, delegator: m.wallet },
        CHAIN_ID,
      );
      assert(
        "root-not-voting-account",
        json(
          await verifyManagerChain(client, [fromWallet], {
            redeemer: m.manager.address,
            config,
          }),
        ) ===
          json({
            ok: false,
            fault: {
              kind: "root-not-voting-account",
              delegator: m.wallet,
              expected: m.va,
            },
          }),
      );
      await expectRefused(
        "E1 Max’s DA redeems the wallet-signed link",
        m,
        m.wallet,
        [fromWallet],
        E2E,
        null,
        `ManagerLinkNotFromVotingAccount(${m.wallet}, ${m.va})`,
        { call: ownCall(m.wallet, fromWallet, E2E) },
      );
      // a relay whose terms name another wallet (buildRelay keeps the parent's)
      const terms = decodeEnforcerTerms(honest.caveats[0].terms);
      if (terms?.kind !== "linked") throw new Error("Not linked terms");
      const otherWallet = await signDelegationWithKey(
        await keyOf(s),
        {
          ...honest,
          caveats: [
            {
              ...honest.caveats[0],
              terms: encodeLinkedTerms({ ...terms, wallet: zet.wallet }),
            },
          ],
        },
        CHAIN_ID,
      );
      assert(
        "mixed-owners",
        json(
          await verifyManagerChain(client, [otherWallet, mToS, m.link], {
            redeemer: zet.manager.address,
            config,
          }),
        ) === json({ ok: false, fault: { kind: "mixed-owners", index: 0 } }),
      );
      let refused = false;
      try {
        forcedCall(m.wallet, [otherWallet, mToS, m.link], E2E);
      } catch (e) {
        refused =
          e instanceof Error &&
          /does not name the voice's wallet/.test(e.message);
      }
      assert("the services refuse to build a vote on it", refused);
      // the wallet word with non-zero upper bytes: viem reads the address, Solidity's abi.decode reverts
      const dirty: Hex = `0x${"ff"}${honest.caveats[0].terms.slice(4)}`;
      const nonCanonical = await signDelegationWithKey(
        await keyOf(s),
        { ...honest, caveats: [{ ...honest.caveats[0], terms: dirty }] },
        CHAIN_ID,
      );
      assert(
        "non-canonical-terms",
        json(
          await verifyManagerChain(client, [nonCanonical, mToS, m.link], {
            redeemer: zet.manager.address,
            config,
          }),
        ) ===
          json({ ok: false, fault: { kind: "non-canonical-terms", index: 0 } }),
      );
      const nc = await redeem(
        zet,
        forcedCall(m.wallet, [nonCanonical, mToS, m.link], E2E),
        "E1 non-canonical",
      );
      assert(
        "refused on chain, nothing sent",
        !nc.ok && nc.hash === null,
        nc.ok ? "ok" : nc.reason,
      );
      note(`non-canonical words on chain: ${nc.ok ? "ok" : nc.reason}`);
      // ANY_DELEGATE: buildDelegation names a delegate, the app never names this one
      const open = await signDelegationWithKey(
        await keyOf(m),
        {
          ...buildDelegation({
            config,
            managerLink: m.link,
            delegateManager: s.manager.address,
            delegateLink: null,
            domainId: config.collectionId,
            capPerQuest: 3n * VOTE,
          }),
          delegate: ANY_BENEFICIARY,
        },
        CHAIN_ID,
      );
      assert(
        "any-delegate",
        json(
          await verifyManagerChain(client, [open, m.link], {
            redeemer: s.manager.address,
            config,
          }),
        ) === json({ ok: false, fault: { kind: "any-delegate", index: 0 } }),
      );
      const sim = await simulateRedemption(client, {
        ...forcedCall(m.wallet, [open, m.link], E2E),
        redeemer: s.manager.address,
      });
      assert(
        "on chain any DA could redeem it (ADR 0037): simulated only, not sent",
        sim.ok,
        sim.ok ? "" : sim.reason,
      );
      const pubCheck = await checkManagerPublication(client, config, {
        chainId: CHAIN_ID,
        kind: "delegation",
        from: m.wallet,
        to: s.wallet,
        delegation: open,
      });
      assert(
        "the publisher refuses it (delegate-not-a-manager)",
        !pubCheck.ok && pubCheck.fault.kind === "delegate-not-a-manager",
        json(pubCheck),
      );
      assert("nothing landed", (await shares(m.wallet, at(E2E, 1))) === before);
    },
  );

  await step(
    "E2",
    "the owner withdraws a position a delegate cast; the voting account cannot",
    async () => {
      const [m, s] = [M(3), M(4)];
      const mToS = kept("E.mToS");
      const term = at(E2E, 1);
      const before = await shares(m.wallet, term);
      await voteCarried(
        "E2 Saulo votes Max on E2E",
        s,
        E2E,
        [{ chain: [mToS, m.link], owner: m.wallet }],
        [{ termId: term, assets: VOTE }],
      );
      const cast = (await shares(m.wallet, term)) - before;
      const redeemCall: WalletCall & { data: Hex } = {
        to: config.multivault,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "redeem",
          args: [m.wallet, term, curveId, cast, 0n],
        }),
        value: 0n,
      };
      const fromVa = await preflightCall(client, m.va, redeemCall);
      assert(
        "the voting account cannot withdraw (MultiVault_RedeemerNotApproved)",
        !fromVa.ok && fromVa.reason === "MultiVault_RedeemerNotApproved",
        fromVa.ok ? "ok" : fromVa.reason,
      );
      await run.sendFromWallet(
        m.w,
        redeemCall,
        "E2 wallet 3 withdraws the shares Saulo cast",
      );
      assert(
        "the wallet withdrew exactly what the delegate cast",
        (await shares(m.wallet, term)) === before,
      );
    },
  );

  await step(
    "E3",
    "publication: a v1 payload, a delegate not a DA of `to`, a relay with no published parent, a re-signed delegation republished under its hash",
    async () => {
      const [m, s, zet] = [M(7), M(8), M(3)];
      const [old, resigned, sToZ] = [
        kept("D5.old"),
        kept("D5.resigned"),
        kept("D5.relay"),
      ];
      const pub = (
        kind: ManagerPublication["kind"],
        from: Member,
        to: Member,
        delegation: SignedDelegation,
      ): ManagerPublication => ({
        chainId: CHAIN_ID,
        kind,
        from: from.wallet,
        to: to.wallet,
        delegation,
      });
      // a version-1 payload: unreadable to the delegation account readers; on the graph a v1 row's object is the DA, so no wallet's reader meets it
      assert(
        "a v1 payload does not decode (ADR 0047)",
        decodeManagerPublication(
          encodePublication({ chainId: CHAIN_ID, delegation: resigned })
            .description,
        ) === null,
      );
      // a delegate that is not a DA of the wallet `to` names
      const misnamed = pub("delegation", m, zet, resigned);
      const misCheck = await checkManagerPublication(client, config, misnamed);
      assert(
        "delegate-not-a-manager",
        json(misCheck) ===
          json({
            ok: false,
            fault: {
              kind: "delegate-not-a-manager",
              delegate: s.manager.address,
              wallet: zet.wallet,
            },
          }),
        json(misCheck),
      );
      // a relay whose parent is not published
      const relayed = pub("relay", s, zet, sToZ);
      const toS = pub("delegation", m, s, resigned);
      const tripleOf = (name: string) =>
        (state.facts[`E3.${name}`] ?? "").toLowerCase();
      const rowIn = (names: string[]) => (r: { tripleId: Hex }) =>
        names.map(tripleOf).includes(r.tripleId.toLowerCase());
      if (!state.facts["E3.published"]) {
        const early = await checkPublicationThroughManager(published, relayed);
        assert(
          "the relay before its parent: parent-missing",
          json(early) ===
            json({ ok: false, fault: { kind: "parent-missing" } }),
          json(early),
        );
        state.facts["E3.misnamed"] = await publishClaim(m, misnamed);
        state.facts["E3.relay"] = await publishClaim(s, relayed);
        save();
        const rows = await waitUntil(
          "the misnamed and relay rows on the indexer",
          async () => {
            const found = (
              await findCarriedThroughManager(published, zet.wallet)
            ).filter(rowIn(["misnamed", "relay"]));
            return found.length >= 2 ? found : null;
          },
        );
        const faults = rows
          .map((r) =>
            r.usable
              ? "usable"
              : r.fault.kind === "publication"
                ? `publication:${r.fault.fault.kind}`
                : r.fault.kind,
          )
          .sort();
        assert(
          "the reader: the misnamed row refused, the orphan relay parent-missing",
          json(faults) ===
            json(["parent-missing", "publication:delegate-not-a-manager"]),
          json(faults),
        );
        // re-signed under the same hash: the valid row first, then the void one, the newest
        state.facts["E3.resigned"] = await publishClaim(m, toS);
        state.facts["E3.old"] = await publishClaim(
          m,
          pub("delegation", m, s, old),
        );
        state.facts["E3.published"] = "yes";
        save();
      }
      const oldCheck = await checkPublicationThroughManager(
        published,
        pub("delegation", m, s, old),
      );
      assert(
        "the void row: bad-signature",
        !oldCheck.ok &&
          oldCheck.fault.kind === "publication" &&
          oldCheck.fault.fault.kind === "bad-signature",
        json(oldCheck),
      );
      assert(
        "the old key no longer signs for the DA, the new one does",
        !(await signsForDelegator(
          client,
          toS,
          getAddress(state.facts["D5.oldKey"]),
        )) &&
          (await signsForDelegator(
            client,
            toS,
            getAddress(state.facts["D5.newKey"]),
          )),
      );
      const rows = await waitUntil(
        "both rows of the hash on the indexer",
        async () => {
          const found = (
            await findCarriedThroughManager(published, s.wallet)
          ).filter(rowIn(["resigned", "old"]));
          return found.length >= 2 ? found : null;
        },
      );
      const kinds = rows
        .map((r) => (r.usable ? "usable" : r.fault.kind))
        .sort();
      assert(
        "the void row refused, the valid row usable",
        json(kinds) === json(["publication", "usable"]),
        json(kinds),
      );
      const found = await waitUntil(
        "the relay usable",
        async () =>
          (await findCarriedThroughManager(published, zet.wallet)).find(
            (r) => r.usable && rowIn(["relay"])(r),
          ) ?? null,
      );
      assert(
        "the relay stands on the valid row",
        found.usable &&
          found.owner === m.wallet &&
          json(found.wallets) === json([m.wallet, s.wallet, zet.wallet]) &&
          json(found.chain.map((d) => d.signature)) ===
            json([sToZ.signature, resigned.signature, m.link.signature]),
        json(found),
      );
    },
  );

  await step(
    "E4",
    "attribution across DA versions, an unknown DA, an own vote and delegated votes in one transaction",
    async () => {
      const [m2, ana] = [M(2), M(8)];
      const voteHash = state.facts["D7.voteHash"] as Hex | undefined; // a transaction hash written by D7
      if (!voteHash)
        throw DRY ? new DrySkip("D7’s vote") : new Error("Run D7 first");
      const [redemption] = (await readRedemptions(client, [voteHash]))[
        voteHash.toLowerCase()
      ];
      assert(
        "the redemption: wallet 8’s VA, redeemed by wallet 2’s DA v3",
        isAddressEqual(redemption.rootDelegator, ana.va) &&
          isAddressEqual(redemption.redeemer, m2.manager.address),
        json(redemption),
      );
      const signal = {
        deposit: { sender_id: ana.va, receiver_id: ana.wallet, receiver: null },
      };
      assert(
        "signalCast credits wallet 2 across versions",
        json(
          signalCast(
            signal,
            [redemption],
            await deriveManagers(CHAIN_ID, [m2.wallet, ana.wallet]),
          ),
        ) === json({ kind: "delegated", delegate: m2.wallet }),
      );
      assert(
        "the resolution credits wallet 2",
        json(
          await castsIn(E2E, [ana], voteHash, E2E.entries.slice(1), [
            m2.wallet,
            ana.wallet,
          ]),
        ) === json([[ana.wallet, m2.wallet]]),
      );
      assert(
        "an unknown DA: credited to the DA itself (ADR 0044)",
        json(
          signalCast(
            signal,
            [redemption],
            await deriveManagers(CHAIN_ID, [ana.wallet]),
          ),
        ) === json({ kind: "delegated", delegate: m2.manager.address }),
      );
      assert(
        "the resolution, unknown DA",
        json(
          await castsIn(E2E, [ana], voteHash, E2E.entries.slice(1), [
            ana.wallet,
          ]),
        ) === json([[ana.wallet, m2.manager.address]]),
      );
      // Saulo's own vote and Max's voice in one redemption by Saulo's DA
      const [m, s] = [M(3), M(4)];
      const mToS = await delegate(m, s);
      const term = at(Y, 2);
      await noCounterStake(m.wallet, [term]);
      await noCounterStake(s.wallet, [term]);
      const call = buildVotesCall({
        multivault: config.multivault,
        curveId,
        voices: [
          {
            chain: [s.link],
            wallet: s.wallet,
            deposits: [{ termId: term, assets: VOTE, minShares: 0n }],
          },
          {
            chain: [mToS, m.link],
            wallet: m.wallet,
            deposits: [{ termId: term, assets: VOTE, minShares: 0n }],
          },
        ],
        quest: {
          config,
          questId: Y.id,
          entryOf: Y.entryOf,
          startsOn: Y.window.startsOn,
          endsOn: Y.window.endsOn,
        },
      });
      const [mBefore, sBefore] = [
        await shares(m.wallet, term),
        await shares(s.wallet, term),
      ];
      const label =
        "E4 Saulo’s own vote and Max’s voice in one redemption on Y";
      const hash = expectOk(await redeem(s, call, label), label);
      await gasOf(label, hash);
      assert(
        "both wallets credited",
        (await shares(m.wallet, term)) > mBefore &&
          (await shares(s.wallet, term)) > sBefore,
      );
      const redemptions = (await readRedemptions(client, [hash]))[
        hash.toLowerCase()
      ];
      assert(
        "one RedeemedDelegation per link",
        json(redemptions.map((r) => [r.rootDelegator, r.redeemer])) ===
          json([
            [s.va, s.manager.address],
            [m.va, s.manager.address],
            [m.va, s.manager.address],
          ]),
        json(redemptions),
      );
      const managers = await deriveManagers(CHAIN_ID, [m.wallet, s.wallet]);
      assert(
        "Saulo’s reads own",
        json(
          signalCast(
            {
              deposit: {
                sender_id: s.va,
                receiver_id: s.wallet,
                receiver: null,
              },
            },
            redemptions,
            managers,
          ),
        ) === json({ kind: "own" }),
      );
      assert(
        "Max’s reads delegated to Saulo",
        json(
          signalCast(
            {
              deposit: {
                sender_id: m.va,
                receiver_id: m.wallet,
                receiver: null,
              },
            },
            redemptions,
            managers,
          ),
        ) === json({ kind: "delegated", delegate: s.wallet }),
      );
      assert(
        "the resolution: Max credited to Saulo only",
        json(await castsIn(Y, [m, s], hash, [term], [m.wallet, s.wallet])) ===
          json([[m.wallet, s.wallet]]),
      );
    },
  );

  // ---------------------------------------------------------------- R. remaining checks (PR #35)

  await step(
    "R1",
    "wallet 3 withdraws its voting account’s approval: Saulo’s plan leaves that voice out (not-approved) and casts the others in one operation; wallet 3 approves again (ADR 0069)",
    async () => {
      const [max, saulo, zet, d6] = [M(3), M(4), M(5), M(6)];
      const approval = async () =>
        (
          await readVotingAccountState(client, {
            wallet: max.wallet,
            votingAccount: max.va,
            multivault: config.multivault,
            fromBlock: deployBlock,
          })
        ).approval;
      assert(
        "wallet 3’s voting account is approved for deposits",
        (await approval()) === "deposit",
      );
      const chainOf = async (owner: Member, name: string) => [
        keep(`R1.${name}`, await delegate(owner, saulo)),
        owner.link,
      ];
      const chains = {
        max: await chainOf(max, "max"),
        zet: await chainOf(zet, "zet"),
        d6: await chainOf(d6, "d6"),
      };
      const carried: CarriedChain[] = [
        { chain: chains.max, owner: max.wallet },
        { chain: chains.zet, owner: zet.wallet },
        { chain: chains.d6, owner: d6.wallet },
      ];
      const none: WalletCall = {
        to: config.multivault,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "approve",
          args: [max.va, 0],
        }),
        value: 0n,
      };
      await run.sendFromWallet(
        max.w,
        none,
        "R1 wallet 3 withdraws its voting account’s approval (approve NONE)",
      );
      try {
        assert("the approval reads none", (await approval()) === "none");
        await expectRefused(
          "R1 Saulo votes wallet 3’s voice alone",
          saulo,
          max.wallet,
          chains.max,
          Z,
          null,
          "MultiVault_SenderNotApproved",
        );
        const { hash } = await voteCarried(
          "R1 Saulo votes the voices of wallets 3, 5 and 6 on Z",
          saulo,
          Z,
          carried,
          undefined,
          [{ owner: max.wallet, reason: "not-approved" }],
        );
        const credited = await castsIn(Z, [max, zet, d6], hash);
        assert(
          "the resolution credits Saulo with wallets 5 and 6 only",
          json(credited) ===
            json([
              [zet.wallet, saulo.wallet],
              [d6.wallet, saulo.wallet],
            ]),
          json(credited),
        );
      } finally {
        if (!DRY && (await approval()) !== "deposit")
          await run.sendFromWallet(
            max.w,
            buildApproveCall(config.multivault, max.va),
            "R1 wallet 3 approves its voting account again (DEPOSIT)",
          );
      }
      assert(
        "the approval reads deposit again",
        (await approval()) === "deposit",
      );
      const again = await simulateRedemption(client, {
        ...forcedCall(max.wallet, chains.max, Z),
        redeemer: saulo.manager.address,
      });
      assert(
        "wallet 3’s voice passes again (simulated from Saulo’s DA, not sent)",
        again.ok,
        again.ok ? "" : again.reason,
      );
    },
  );

  await step(
    "R2",
    "wallet 13 sets up fresh and signs the manager link with capPerQuest = maxUint256 (ADR 0073); the enforcer accepts it for an own vote",
    async () => {
      const w = wallets.get(FRESH);
      if (!w) throw new Error(`No wallet ${FRESH}`);
      const wallet = w.account.address;
      let link = state.links[FRESH] ?? null;
      if (!link) {
        const signed = await setUp({ n: FRESH, wallet, w }, maxUint256);
        if (!signed) throw new Error("The setup signed no manager link");
        state.links[FRESH] = signed;
        save();
        link = signed;
      }
      const caveat = link.caveats.find((c) =>
        isAddressEqual(c.enforcer, config.enforcer),
      );
      const terms = caveat ? decodeEnforcerTerms(caveat.terms) : null;
      assert(
        "the manager link’s cap per quest is maxUint256",
        terms?.kind === "manager-link" && terms.capPerQuest === maxUint256,
        json(terms),
      );
      const pending: Member = {
        n: FRESH,
        wallet,
        w,
        va: (await deriveVotingAccount(CHAIN_ID, wallet)).address,
        link,
        manager: await managerNamed(wallet, link),
      };
      if (
        !(await links.managerLinksOf(wallet)).some(
          (l) => hashOf(l) === hashOf(pending.link),
        )
      ) {
        await askPublisherFirst(pending, {
          chainId: CHAIN_ID,
          kind: "manager-link",
          from: wallet,
          to: wallet,
          delegation: link,
        });
        await publishManagerLink(pending, link);
      }
      const m = await loadMember(FRESH);
      assert(
        "activeManager: wallet 13 linked through the uncapped link",
        hashOf(m.link) === hashOf(link),
      );
      await ownVote(
        "R2 wallet 13 votes its own on IMPL through the uncapped link",
        m,
        IMPL,
        at(IMPL, 1),
      );
    },
  );

  await step(
    "R3",
    'wallet 13 saves its delegates as "My delegates" does; a save stopped after its revocation and first signature resumes through adoptSigned and finishes only what is left',
    async () => {
      const m = fresh();
      const [a, b, c] = [M(5), M(8), M(7)];
      assert(
        "wallet 13 carries no voice: no relay to plan",
        (await findCarriedThroughManager(published, m.wallet)).length === 0,
      );
      const total = 6n * VOTE;
      const every = config.collectionId;
      if (!state.facts["R3.first"]) {
        assert(
          "wallet 13 gives nothing yet",
          (await givenBy(m.wallet)).length === 0,
        );
        const first = await saveDelegates(
          m,
          {
            total,
            rows: [{ delegate: a.wallet, percent: 100, domainId: every }],
            current: [],
          },
          "R3 first save",
        );
        assert(
          "first save: one delegation, to wallet 5",
          first.stoppedBy === null && first.signed.length === 1,
        );
        state.facts["R3.first"] = first.signed[0].hash;
        save();
      }
      const firstHash = state.facts["R3.first"];
      const current = await waitUntil(
        "wallet 13’s delegation to wallet 5 on the indexer",
        async () => {
          const g = await givenBy(m.wallet);
          return g.some((x) => lower(x.hash) === lower(firstHash)) ? g : null;
        },
      );
      assert(
        "read: wallet 5 at the whole total",
        current.length === 1 &&
          isAddressEqual(current[0].delegate, a.wallet) &&
          current[0].cap === total,
        json(current),
      );
      const rows: DelegateRow[] = [
        { delegate: b.wallet, percent: 50, domainId: every },
        { delegate: c.wallet, percent: 50, domainId: every },
      ];
      const whole = planSave({ total, rows, current, voices: [], relays: [] });
      assert(
        "the edit plans one revocation and two signatures",
        whole.kind === "ok" &&
          whole.revoke.length === 1 &&
          whole.sign.length === 2,
        json(whole),
      );
      const stopped = await saveDelegates(
        m,
        { total, rows, current },
        "R3 edit",
        2,
      );
      assert(
        "the save stopped after the revocation and the first signature",
        stopped.done === 2 &&
          stopped.signed.length === 1 &&
          stopped.stoppedBy !== null,
        json(stopped),
      );
      assert(
        "wallet 5’s delegation is disabled",
        await isDisabled(client, hashOf(current[0].delegation)),
      );
      const signedB = keep("R3.b", stopped.signed[0]);
      const after = await waitUntil(
        "the delegation to wallet 8 on the indexer",
        async () => {
          const g = await givenBy(m.wallet);
          return g.some((x) => lower(x.hash) === lower(signedB.hash))
            ? g
            : null;
        },
      );
      assert(
        "read again: wallet 8’s live, wallet 5’s gone",
        json(after.map((g) => g.delegate)) === json([b.wallet]),
        json(after),
      );
      const adopted = adoptSigned({
        total,
        rows,
        before: current.map((d) => d.hash),
        current: after,
      });
      assert(
        "adoptSigned: wallet 8’s row takes the delegation the save signed, wallet 7’s has none",
        lower(adopted[0].current ?? "") === lower(signedB.hash) &&
          adopted[1].current === undefined,
        json(adopted),
      );
      const left = planSave({
        total,
        rows: adopted,
        current: after,
        voices: [],
        relays: [],
      });
      assert(
        "left: one signature (wallet 7), no revocation, no relay",
        left.kind === "ok" &&
          left.revoke.length === 0 &&
          left.sign.length === 1 &&
          isAddressEqual(left.sign[0].delegate, c.wallet) &&
          left.revokeRelays.length === 0 &&
          left.signRelays.length === 0,
        json(left),
      );
      const resumed = await saveDelegates(
        m,
        { total, rows: adopted, current: after },
        "R3 resume",
      );
      assert(
        "the resume signs wallet 7’s only",
        resumed.stoppedBy === null &&
          resumed.done === 1 &&
          resumed.signed.length === 1,
        json(resumed),
      );
      const signedC = keep("R3.c", resumed.signed[0]);
      const final = await waitUntil(
        "both delegations on the indexer",
        async () => {
          const g = await givenBy(m.wallet);
          return g.length === 2 ? g : null;
        },
      );
      const lines = final
        .map((g) => [lower(g.hash), g.delegate, g.cap])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      const expected = [
        [lower(signedB.hash), b.wallet, total / 2n],
        [lower(signedC.hash), c.wallet, total / 2n],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      assert(
        "final: wallets 8 and 7, half the total each",
        json(lines) === json(expected),
        json(lines),
      );
    },
  );

  await step(
    "R4",
    "wallet 8 votes wallet 13’s voice on Y: the uncapped manager link at the root of a delegated chain (ADR 0073)",
    async () => {
      const [m, b] = [fresh(), M(8)];
      const toB = kept("R3.b");
      const { hash } = await voteCarried(
        "R4 wallet 8 votes wallet 13 on Y (2 links, uncapped link)",
        b,
        Y,
        [{ chain: [toB, m.link], owner: m.wallet }],
      );
      assert(
        "the resolution credits wallet 8",
        json(await castsIn(Y, [m], hash)) === json([[m.wallet, b.wallet]]),
      );
    },
  );

  await step(
    "R5",
    "wallet 13 loses its key: listSignedByThroughManager feeds the tick list, the recovery re-signs only the ticked one, the unticked stays void",
    async () => {
      const [m, b, c] = [fresh(), M(8), M(7)];
      const [toB, toC] = [kept("R3.b"), kept("R3.c")];
      const toA = state.facts["R3.first"];
      await deleteManagerKey(CHAIN_ID, m.wallet, keys);
      const recoveryCtx = { config, client, keys, links: linksWithState };
      const lost = await detectRecovery(recoveryCtx, m.wallet);
      if (lost.kind !== "no-key")
        throw new Error(`Not a lost key: ${lost.kind}`);
      // useManagerSecurity.resignCandidates: what the wallet published, signed by this DA
      const candidates = (
        await listSignedByThroughManager(published, m.wallet)
      ).filter(({ publication }) =>
        isAddressEqual(publication.delegation.delegator, lost.manager.address),
      );
      const listed = candidates
        .map((x) => lower(x.publication.delegation.hash))
        .sort();
      assert(
        "the tick list: the three delegations wallet 13 signed",
        json(listed) === json([toA, toB.hash, toC.hash].map(lower).sort()),
        json(listed),
      );
      const onDm = await listManagerKeys(client, m.manager, {
        fromBlock: deployBlock,
      });
      const newKey = await prepareNewKey(CHAIN_ID, m.wallet, keys);
      await run.sendFromWallet(
        m.w,
        { to: newKey.address, value: FLOAT },
        "R5 wallet 13 floats its new key",
      );
      const recovered = await recoverKey({
        ctx: recoveryCtx,
        client,
        wallet: m.w,
        state: lost,
        newKey,
        remove: onDm.map((k) => k.address),
        submitter: run.keyOf(
          newKey,
          "R5 wallet 13 replaces its lost key (wallet-signed)",
        ),
      });
      await gasOf(
        "R5 wallet 13 replaces its lost key",
        expectOk(recovered, "recoverKey"),
      );
      assert(
        "recovery healthy",
        (await detectRecovery(recoveryCtx, m.wallet)).kind === "healthy",
      );
      const everything = await planResign(
        { config, client },
        {
          manager: m.manager.address,
          signed: candidates.map((x) => x.publication.delegation),
        },
      );
      assert(
        "planResign over the whole list: wallet 5’s skipped (disabled), wallets 8 and 7 to re-sign",
        json(everything.skipped.map((x) => [lower(x.hash), x.reason])) ===
          json([[lower(toA), "disabled"]]) &&
          json(everything.replacements.map((r) => lower(r.old.hash)).sort()) ===
            json([toB.hash, toC.hash].map(lower).sort()),
        json({
          skipped: everything.skipped,
          replacements: everything.replacements.map((r) => r.old.hash),
        }),
      );
      // the user ticks wallet 8's only
      const ticked = candidates.filter(
        (x) => lower(x.publication.delegation.hash) === lower(toB.hash),
      );
      const resignPlan = await planResign(
        { config, client },
        {
          manager: ticked[0].publication.delegation.delegator,
          signed: ticked.map((t) => t.publication.delegation),
        },
      );
      const [resigned] = await runResign(newKey, CHAIN_ID, resignPlan);
      assert(
        "one re-signed, same hash, new signature",
        resignPlan.replacements.length === 1 &&
          hashOf(resigned) === hashOf(toB) &&
          resigned.signature !== toB.signature,
      );
      keep("R5.b", resigned);
      const publication: ManagerPublication = {
        ...ticked[0].publication,
        delegation: resigned,
      };
      await askPublisherFirst(m, publication);
      await publishClaim(m, publication);
      await waitUntil(
        "the re-signed delegation usable for wallet 8",
        async () =>
          (await findCarriedThroughManager(published, b.wallet)).find(
            (r) =>
              r.usable &&
              lower(r.chain[0].hash) === lower(toB.hash) &&
              r.chain[0].signature === resigned.signature,
          ) ?? null,
      );
      const unticked = await verifyManagerChain(client, [toC, m.link], {
        redeemer: c.manager.address,
        config,
      });
      assert(
        "the unticked delegation to wallet 7: bad signature",
        !unticked.ok && unticked.fault.kind === "bad-signature",
        json(unticked),
      );
      const rowsForC = (
        await findCarriedThroughManager(published, c.wallet)
      ).filter((r) => r.usable && lower(r.chain[0].hash) === lower(toC.hash));
      assert("wallet 7’s reader finds it unusable", rowsForC.length === 0);
      await expectRefused(
        "R5 wallet 7 votes wallet 13 through the unticked delegation",
        c,
        m.wallet,
        [toC, m.link],
        Z,
        null,
        "InvalidERC1271Signature",
      );
      await voteCarried(
        "R5 wallet 8 votes wallet 13 on Z through the re-signed delegation",
        b,
        Z,
        [{ chain: [resigned, m.link], owner: m.wallet }],
      );
    },
  );

  // ---------------------------------------------------------------- final state

  await step("Z", "final state of each wallet (read only)", async () => {
    for (const n of NUMBERS) {
      const m = M(n);
      const active = await activeManager({ config, client, links }, m.wallet);
      const key = await loadManagerKey(CHAIN_ID, m.wallet, keys);
      const dms: string[] = [];
      for (let v = 1; v <= 3; v++) {
        const dm = await deriveDelegationAccount(CHAIN_ID, m.wallet, v);
        const st = await readManagerState(client, {
          dm: dm.address,
          wallet: m.wallet,
          key: key?.address,
        });
        if (st.deployed)
          dms.push(
            `v${v} ${short(dm.address)} wallet ${st.walletIsSigner ? "signer" : "NOT signer"}, key ${st.keyIsSigner ? "signer" : "not signer"}`,
          );
      }
      note(
        `wallet ${n} ${m.wallet}: ${active.kind}${"manager" in active ? ` v${active.manager.version}` : ""}; VA ${formatEther(await balance(m.va))}; key ${key ? `${short(key.address)} float ${formatEther(await balance(key.address))}` : "none"}; ${dms.join("; ")}`,
      );
    }
    // the stale-state guard: a disabled link the state file still names
    for (const n of NUMBERS)
      if (await isDisabled(client, hashOf(M(n).link)))
        note(`wallet ${n}: its last link is disabled`);
    await sleep(0);
  });
}

try {
  await main();
} finally {
  run.report();
}
if (run.results.some((r) => r.status === "fail")) process.exit(1);
