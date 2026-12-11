import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
/**
 * End-to-end run of the delegation account services (spec/plan/delegation-account.md,
 * step 4; ADR 0040) on Intuition TESTNET 13579, with real transactions: the
 * wallets are the OWS wallets `${OWS_PREFIX}1..10`, signing only through OWS
 * (`signHash`, at the account's own HD index); the browser keys are throwaway
 * testnet keys made by `createManagerKey`, kept in the state file. Every call
 * is built by the app's services in `src/delegation/`; this script only
 * sends, waits and asserts. It mirrors `delegation-account.fork.test.ts`.
 *
 *   cd packages/core && bun --env-file=<path to apps/web/.env> scripts/e2e-testnet.ts \
 *     --state=<file outside the repo> [--dry-run] [--only=<step ids>]
 *     [--own-vote=<quest>:<entry>] [--delegated=<quest>:<entry>[,<quest>:<entry>[,<quest>:<entry>]]]
 *     [--setup-fresh=<n> --own-vote=<quest>:<entry>]
 *
 * `--setup-fresh=<n>` runs only the setup of OWS wallet n with every popup saver
 * (ADRs 0056, 0065), refused unless its voting account and DA v1 have no code,
 * counts the wallet popups, reads the voting account's owner, then casts one own
 * vote through the delegation account on the `--own-vote` quest (steps F1, F2).
 *
 * Needs INTUITION_PIN_API_KEY (the manager links' payloads are pinned). The
 * chain, vault and indexer come from the app's network config, the enforcer and
 * the predicate atoms from `deployments/13579.json`.
 *
 * Quests (user's rule, 2026-12-08): the run votes only on a real quest of the
 * collection or on a test quest the user approved, named by term ids:
 * `--own-vote` for the owners' own votes, `--delegated` for the delegated ones
 * (one delegation votes once per quest: C's vote through B's relay of A's
 * delegation needs another quest than B's, or it is refused `DelegationAlreadyUsed`). Its delegation window is
 * read as the enforcer reads it (admin-held `starts_on` / `ends_on`, start + 3
 * days .. end - 1 day). Own votes need no window (ADR 0033). Without a named
 * quest, or outside the window, every vote is an `eth_call` simulation of the
 * DA's redemption on the simulation quest: nothing is deposited, the step
 * asserts the enforcer's reason and is reported `blocked`.
 *
 * Parties: A, B, C = wallets 3, 4, 5 (A delegates to B, B relays to C);
 * D, E, F = wallets 6, 7, 8 (the lost-key recovery). Wallet 2 (its DA v1 taken
 * over) and wallet 9 (AGAINST on a quest entry) are left out by the stress test's state.
 *
 * Steps (each asserts an on-chain outcome; a failure prints the decoded reason):
 *  1. setup of A..F with every popup saver (ADRs 0056, 0065): the planned popups are the popups opened
 *  2. manager links published (wallet as creator), after the Quest publisher's pure checks;
 *     the indexer's reader makes each DA active
 *  3. each party's own vote through its manager link
 *  4. A -> B delegation, B -> C relay (keys sign); the publisher's checks (the relay of an unpublished
 *     delegation is refused parent-missing); B and C vote; attribution
 *  5. B revokes its relay (C refused: CannotUseADisabledDelegation); B disables its manager link
 *     (B refused: DelegateLinkDisabled)
 *  6. D -> E, E -> F; D loses its key: replaceSigner + removeSigner; the old signature is void
 *     (InvalidERC1271Signature); the new key re-signs with the same hash; F's relay holds
 *  7. B moves to DA v2 (deployed by the addSigner operation's initCode); A follows: the old
 *     delegation revoked, re-signed to v2, which votes
 *
 * Re-runnable: completed steps and what later steps need are kept in the state file.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  getAddress,
  parseAbi,
  hashMessage,
  hashTypedData,
  http,
  isAddressEqual,
  keccak256,
  parseEther,
  recoverAddress,
  serializeTransaction,
  toHex,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { toAccount } from "viem/accounts";

import {
  DEFAULT_SETUP_OPTIONS,
  buildAddSignerUserOp,
  buildKeySetupCall,
  buildSetupCall,
  createAndKeepManagerKey,
  planSetup,
  popupCount,
  readSetupState,
  sendKeySetupCall,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupContext,
  type SetupOptions,
} from "../src/delegation/account-setup";
import {
  activeManager,
  type ManagerLinkReader,
} from "../src/delegation/active-manager";
import { planDelegateVote } from "../src/delegation/delegate-vote";
import { readRedemptions, signalCast } from "../src/delegation/delegated-votes";
import {
  deriveDelegationAccount,
  readManagerState,
  type DelegationAccount,
} from "../src/delegation/delegation-account";
import {
  readDelegationWindow,
  windowStatus,
  type DelegationWindow,
} from "../src/delegation/delegation-window";
import { buildDelegation, buildRelay } from "../src/delegation/delegations";
import { planFollow, runFollow } from "../src/delegation/follow";
import { FRAMEWORK } from "../src/delegation/framework";
import { deriveManagers } from "../src/delegation/manager-attribution";
import {
  createManagerKey,
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "../src/delegation/manager-key";
import {
  deleteManagerKey,
  loadManagerKey,
  loadPendingManagerKey,
  type KeyStorage,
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
  planKeyReplacement,
  planResign,
  prepareNewKey,
  recoverKey,
  runResign,
} from "../src/delegation/manager-recovery";
import { planOwnVote, castOwnVote } from "../src/delegation/own-vote";
import {
  accountLinkTriples,
  checkManagerPublication,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  prepareManagerPublication,
  resolveDelegatesTo,
  signsForDelegator,
  type ManagerPublication,
} from "../src/delegation/publication";
import {
  checkPublicationThroughManager,
  managerLinkReader,
  type PublishedContext,
} from "../src/delegation/published-delegations";
import {
  questVoteEnforcerDeployment,
  readEntryWitness,
  type QuestVoteEnforcerConfig,
} from "../src/delegation/quest-vote-enforcer";
import {
  redeemThroughManager,
  simulateRedemption,
} from "../src/delegation/redemption";
import {
  isDisabled,
  revokeDelegation,
  revokeManagerLink,
} from "../src/delegation/revocation";
import type { SignedDelegation } from "../src/delegation/signing";
import { keySubmitter, type Submitter } from "../src/delegation/user-operation";
import { buildVotesCall, type RedeemCall } from "../src/delegation/vote";
import {
  deriveVotingAccount,
  type WalletCall,
} from "../src/delegation/voting-account";
import { multivaultV2Abi } from "../src/intuition/abi";
import { INTUITION_NETWORKS } from "../src/intuition/network";
import { matchDelegatedCasts } from "../src/quests/resolution";
import { readDelegationEvents } from "../src/quests/resolution-reads";
import type { GraphqlRequest, ScheduleCandidate } from "../src/quests/schedule";

// ------------------------------------------------------------------ configuration

const argv = process.argv.slice(2);
const flag = (name: string) =>
  argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const DRY = argv.includes("--dry-run");
const STATE_FILE = flag("state");
const ONLY = flag("only")?.split(",");
const TERM_ID = /^0x[0-9a-f]{64}$/;
/** `<quest term id>:<entry triple term id>` pairs, comma-separated. */
function questPairs(name: string): Array<{ id: Hex; entry: Hex }> {
  const value = flag(name);
  if (!value) return [];
  return value.split(",").map((pair) => {
    const [id, entry] = pair.toLowerCase().split(":");
    if (!TERM_ID.test(id ?? "") || !TERM_ID.test(entry ?? ""))
      throw new Error(`--${name} takes <quest term id>:<entry term id> pairs`);
    return { id: id as Hex, entry: entry as Hex }; // both checked as 32-byte hex above
  });
}
/** Where the owners' own votes are cast (one per party), when named. */
const OWN_VOTE = questPairs("own-vote")[0];
/** Where delegated votes are cast: 1st B's and F's votes, 2nd C's relayed vote, 3rd B v2's after the follow (the last one repeats). */
const DELEGATED = questPairs("delegated");
/** The OWS wallet number set up from scratch with every saver (ADR 0065), when given. */
const SETUP_FRESH = flag("setup-fresh");

const NETWORK = INTUITION_NETWORKS.testnet;
const CHAIN: Chain = NETWORK.chain;
const CHAIN_ID = CHAIN.id;
const RPC = CHAIN.rpcUrls.default.http[0];
const GRAPHQL = NETWORK.graphqlUrl;
const PIN_API = "https://pin.intuition.systems/v1/graphql";
const PREFIX = process.env.OWS_PREFIX ?? "trust-testing-account";
const SLIPPAGE_BPS = 100n;

/** The setup's amounts, as a user types them (spec "Setup"); the voting accounts are already funded. */
const AMOUNTS = { budget: parseEther("0.01"), float: parseEther("0.01") };
const LINK_CAP = parseEther("0.005");
const DELEGATION_CAP = parseEther("0.003");
const RELAY_CAP = parseEther("0.002");

/** Wallet numbers of the parties (see the header). */
const PARTIES = { A: 3, B: 4, C: 5, D: 6, E: 7, F: 8 } as const;
type PartyName = keyof typeof PARTIES;
// Object.keys widens to string[]; PARTIES is a literal object, so its keys are exactly PartyName.
const PARTY_NAMES = Object.keys(PARTIES) as PartyName[];

/**
 * The quest the votes are simulated on when no quest is named for deposits:
 * "Implement a feedback", created by Jeremie's 0x868f…Daf0, its schedule held by
 * the enforcer's admin 0x0478…0F74 (13579 indexer, 2026-12-08). Simulations
 * deposit nothing.
 */
const SIMULATION_QUEST = {
  id: "0xc69eb88d2c8a8d296ef6e6b1e6bb6a2cb49b49e1c39f34eaf503fed225354538",
  entry: "0x9fa5d5d412d99045571e5bbb3488cba364ebe5d735f061bc11621cea1773c2de",
} as const satisfies { id: Hex; entry: Hex };

if (!DRY && !STATE_FILE)
  throw new Error(
    "--state=<file> is required for a live run: it keeps the throwaway browser keys, outside the repo",
  );

// ------------------------------------------------------------------ results and state

type Tx = { what: string; hash: Hex; gasUsed: string };
type Status = "pass" | "fail" | "blocked" | "dry" | "skipped";
type StepResult = {
  id: string;
  title: string;
  status: Status;
  assertions: string[];
  txs: Tx[];
  notes: string[];
};

/** A party once set up: its delegation account key, DA, signed manager link and its publication's triple. */
type PartyState = {
  wallet: Address;
  votingAccount: Address;
  manager: Address;
  version: number;
  link: SignedDelegation;
  linkTriple?: Hex;
};

type State = {
  done: Record<string, StepResult>;
  keys: Record<string, string>;
  parties: Partial<Record<PartyName, PartyState>>;
  delegations: Record<string, SignedDelegation>;
  /** `--setup-fresh` runs, by wallet number. */
  fresh?: Record<
    string,
    {
      n: number;
      wallet: Address;
      votingAccount: Address;
      manager: Address;
      link: SignedDelegation;
    }
  >;
};

const json = (v: unknown) =>
  JSON.stringify(
    v,
    (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x),
    2,
  );
const revive = (text: string): unknown =>
  JSON.parse(text, (_k, x: unknown) =>
    typeof x === "string" && /^\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x,
  );
const state: State =
  STATE_FILE && existsSync(STATE_FILE)
    ? (revive(readFileSync(STATE_FILE, "utf8")) as State) // our own file, written by `save`
    : { done: {}, keys: {}, parties: {}, delegations: {} };
const save = () => {
  if (STATE_FILE && !DRY) writeFileSync(STATE_FILE, json(state));
};

const results: StepResult[] = [];
let current: StepResult;
const log = (line: string) => console.log(line);

class Blocked extends Error {}
class DrySkip extends Error {}

function assert(name: string, ok: boolean, detail = ""): void {
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`;
  current.assertions.push(line);
  log(`    ${line}`);
  if (!ok)
    throw new Error(`Assertion failed: ${name}${detail ? ` (${detail})` : ""}`);
}
const note = (line: string) => {
  current.notes.push(line);
  log(`    note: ${line}`);
};
/** Marks the step blocked by something outside the script (no open window, no quest named) and stops it. */
const blocked = (why: string): never => {
  throw new Blocked(why);
};

async function step(
  id: string,
  title: string,
  body: () => Promise<void>,
): Promise<void> {
  current = { id, title, status: "pass", assertions: [], txs: [], notes: [] };
  results.push(current);
  log(`\n== ${id}. ${title}${DRY ? " (dry run)" : ""}`);
  const earlier = state.done[id];
  if (ONLY && !ONLY.includes(id)) {
    if (earlier) Object.assign(current, earlier);
    else current.status = "skipped";
    log("   not selected (--only)");
    return;
  }
  if (!DRY && earlier?.status === "pass") {
    Object.assign(current, earlier, {
      notes: [...earlier.notes, "done in an earlier run"],
    });
    log("   already done (state file)");
    return;
  }
  try {
    await body();
  } catch (error) {
    if (error instanceof Blocked) {
      current.status = "blocked";
      current.notes.push(`BLOCKED: ${error.message}`);
      log(`    BLOCKED: ${error.message}`);
    } else if (error instanceof DrySkip) {
      current.status = "dry";
      log(`    [dry-run] stops before: ${error.message}`);
    } else {
      current.status = "fail";
      current.notes.push(
        `FAILED: ${error instanceof Error ? error.message : String(error)}`,
      );
      log(
        `    FAILED: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!DRY) {
    state.done[id] = current;
    save();
  }
}

// ------------------------------------------------------------------ chain, indexer, pin

/** No block-number cache: a log scan's upper bound must include the block just mined. */
const client: PublicClient = createPublicClient({
  chain: CHAIN,
  transport: http(RPC, { retryCount: 3 }),
  cacheTime: 0,
});

// read from the file: `deployments.ts` globs the manifests through Vite, which a script does not run under
const manifest: unknown = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../deployments/13579.json", import.meta.url)),
    "utf8",
  ),
);
const deployment = questVoteEnforcerDeployment(
  CHAIN_ID,
  { [CHAIN_ID]: manifest },
  { multivault: NETWORK.multivault },
);
if (deployment.kind !== "deployed")
  throw new Error(`QuestVoteEnforcer on ${CHAIN_ID}: ${deployment.kind}`);
const config: QuestVoteEnforcerConfig = deployment.config;
const { deployBlock, predicates } = deployment;

const gql: GraphqlRequest = async (query, variables) => {
  const res = await fetch(GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const body = (await res.json()) as {
    data?: unknown;
    errors?: Array<{ message: string }>;
  }; // the indexer's envelope
  if (body.errors?.length)
    throw new Error(`GraphQL: ${body.errors.map((e) => e.message).join("; ")}`);
  return body.data;
};

async function pin(thing: {
  name: string;
  description: string;
  image: string;
  url: string;
}): Promise<string> {
  const res = await fetch(PIN_API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: process.env.INTUITION_PIN_API_KEY ?? "",
    },
    body: JSON.stringify({
      query: "mutation($t: PinThingInput!) { pinThing(thing: $t) { uri } }",
      variables: { t: thing },
    }),
  });
  const body = (await res.json()) as { data?: { pinThing?: { uri?: string } } }; // pin API envelope
  const uri = body.data?.pinThing?.uri;
  if (!uri)
    throw new Error(`pin failed for "${thing.name}" (HTTP ${res.status})`); // the body may echo the key's context: not printed
  return uri;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitUntil<T>(
  what: string,
  probe: () => Promise<T | null | false>,
  timeoutMs = 300_000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() - start > timeoutMs)
      throw new Error(`Timed out waiting for ${what}`);
    await sleep(5_000);
  }
}

// ------------------------------------------------------------------ OWS wallets

const requireCjs = createRequire(import.meta.url);
// require returns any; the shape below is the subset of @open-wallet-standard/core this script calls.
const ows = requireCjs(
  `${execSync("npm root -g").toString().trim()}/@open-wallet-standard/core`,
) as {
  signHash: (
    wallet: string,
    chain: string,
    hash: string,
    passphrase?: string,
    index?: number,
  ) => { signature: string; recoveryId: number };
  listWallets: () => Array<{
    name: string;
    accounts: Array<{
      chainId: string;
      address: string;
      derivationPath?: string;
    }>;
  }>;
};

type Wallet = WalletClient<Transport, Chain, Account>;

/** An OWS wallet as a viem account: every signature is OWS `signHash` of the digest viem computes. */
function owsWallet(n: number): Wallet {
  const name = `${PREFIX}${n}`;
  const found = ows.listWallets().find((w) => w.name === name);
  const evm = found?.accounts.find((a) => a.chainId.startsWith("eip155:"));
  if (!evm) throw new Error(`OWS wallet ${name} not found`);
  // wallets 1..10 share one mnemonic: OWS signs at the account's own HD index (account n = index n - 1);
  // 12 and 13 each have their own seed, resolved by name, at the index OWS lists
  const index = Number((evm.derivationPath ?? "").split("/").pop());
  if (n <= 10 && index !== n - 1)
    throw new Error(`${name} is at HD index ${index}, expected ${n - 1}`);
  const sign = (hash: Hex) => {
    const r = ows.signHash(name, `eip155:${CHAIN_ID}`, hash, undefined, index);
    const rs = r.signature.replace(/^0x/, "").slice(0, 128);
    return { rs, recoveryId: r.recoveryId };
  };
  const sign65 = (hash: Hex): Hex => {
    const { rs, recoveryId } = sign(hash);
    // OZ ECDSA and the DeleGators want v in {27, 28}; OWS returns the recovery id
    return `0x${rs}${(27 + recoveryId).toString(16)}`;
  };
  const account = toAccount({
    address: getAddress(evm.address),
    async sign({ hash }) {
      return sign65(hash);
    },
    async signMessage({ message }) {
      return sign65(hashMessage(message));
    },
    async signTypedData(typedData) {
      return sign65(hashTypedData(typedData));
    },
    async signTransaction(transaction, options) {
      const serializer = options?.serializer ?? serializeTransaction;
      const { rs, recoveryId } = sign(keccak256(await serializer(transaction)));
      return serializer(transaction, {
        r: `0x${rs.slice(0, 64)}`,
        s: `0x${rs.slice(64, 128)}`,
        yParity: recoveryId,
      });
    },
  });
  return createWalletClient({
    account,
    chain: CHAIN,
    transport: http(RPC, { retryCount: 3 }),
  });
}

/** Refuses to run if an OWS wallet would sign as another address. */
async function selfTest(wallets: Wallet[]): Promise<void> {
  for (const w of wallets) {
    const hash = keccak256(toHex(`quest-e2e ${w.account.address}`));
    const signature = await w.account.sign?.({ hash });
    if (!signature) throw new Error("OWS bridge: no raw signer");
    const who = await recoverAddress({ hash, signature });
    if (!isAddressEqual(who, w.account.address))
      throw new Error(`OWS signs as ${who}, expected ${w.account.address}`);
  }
  log(`OWS self-test: ${wallets.length} wallets sign as their own address`);
}

// fromEntries loses the key type; the entries map every PartyName, so the record is complete.
const wallets = Object.fromEntries(
  Object.entries(PARTIES).map(([p, n]) => [p, owsWallet(n)]),
) as Record<PartyName, Wallet>;

// ------------------------------------------------------------------ keys, links, sending

/** The browser's key store, kept in the state file (throwaway testnet keys). */
const keys: KeyStorage = {
  get: async (id) => state.keys[id] ?? null,
  set: async (id, value) => {
    state.keys[id] = value;
    save();
  },
  delete: async (id) => {
    delete state.keys[id];
    save();
  },
};

const delegatesTo = await resolveDelegatesTo(gql);
if (delegatesTo.kind !== "found")
  throw new Error('No "delegates to" predicate on 13579');
const published: PublishedContext = {
  gql,
  client,
  config,
  predicateId: delegatesTo.predicateId,
  managerPredicateId: predicates.hasDelegationManagerId,
  publisher: deployment.publisher,
};
/** The manager links the indexer serves (ADR 0053), as the app reads them. */
const links: ManagerLinkReader = managerLinkReader(published);

const record = (what: string, hash: Hex, gasUsed: bigint) => {
  current.txs.push({ what, hash, gasUsed: gasUsed.toString() });
  log(`    tx ${what}: ${hash} (gas ${gasUsed})`);
};

/** A wallet transaction: simulated, sent, waited for; refused in a dry run. */
async function sendFromWallet(
  w: Wallet,
  call: WalletCall,
  what: string,
): Promise<Hex> {
  if (DRY) throw new DrySkip(`${what} (wallet transaction)`);
  const hash = await w.sendTransaction({
    to: call.to,
    data: call.data,
    value: call.value,
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  record(what, hash, receipt.gasUsed);
  if (receipt.status !== "success")
    throw new Error(`${what} reverted on chain: ${hash}`);
  return hash;
}

/** The key as `handleOps` sender, its receipts recorded. */
function keyOf(key: ManagerKey, what: string): Submitter {
  const inner = keySubmitter(
    keyAccount(key),
    CHAIN,
    http(RPC, { retryCount: 3 }),
  );
  return {
    address: inner.address,
    async send(call) {
      if (DRY) throw new DrySkip(`${what} (key-submitted user operation)`);
      const sent = await inner.send(call);
      record(what, sent.hash, sent.receipt.gasUsed);
      return sent;
    },
  };
}

/** A user operation's outcome as the services return it: a refusal or failure throws with its decoded reason. */
function expectOk(
  result: { ok: boolean; reason?: string; message?: string; hash?: Hex | null },
  what: string,
): Hex {
  if (!result.ok || !result.hash)
    throw new Error(
      `${what}: ${result.message ?? ""} [${result.reason ?? "no reason"}]`,
    );
  return result.hash;
}

const keyFor = async (p: PartyName): Promise<ManagerKey> => {
  const key = await loadManagerKey(CHAIN_ID, wallets[p].account.address, keys);
  if (!key)
    throw DRY
      ? new DrySkip(`${p}'s key (made by the setup)`)
      : new Error(`${p} has no manager key`);
  return key;
};
const party = (p: PartyName): PartyState => {
  const s = state.parties[p];
  if (!s)
    throw DRY ? new DrySkip(`${p}'s setup`) : new Error(`${p} is not set up`);
  return s;
};
const delegation = (name: string): SignedDelegation => {
  const d = state.delegations[name];
  if (!d)
    throw DRY
      ? new DrySkip(`delegation ${name}`)
      : new Error(`No delegation ${name}`);
  return d;
};
async function delegateLink(p: PartyName): Promise<DelegateLink> {
  const s = party(p);
  const result = await delegateLinkOf(config, s.wallet, s.link);
  if (!result.ok)
    throw new Error(`${p}'s link is not a manager link: ${result.reason}`);
  return result.delegateLink;
}
const managerOf = async (p: PartyName): Promise<DelegationAccount> =>
  deriveDelegationAccount(CHAIN_ID, party(p).wallet, party(p).version);

// ------------------------------------------------------------------ quests

type Quest = {
  id: Hex;
  entry: Hex;
  window: DelegationWindow & { kind: "scheduled" };
  entryOf: (t: Hex) => Hex | undefined;
};

const SCHEDULE = /* GraphQL */ `
  query QuestScheduleCandidates(
    $questId: String!
    $predicates: [String!]!
    $admins: [String!]!
  ) {
    triples(
      where: {
        subject_id: { _eq: $questId }
        predicate_id: { _in: $predicates }
      }
    ) {
      predicate_id
      object {
        data
      }
      positions(where: { account_id: { _in: $admins }, shares: { _gt: "0" } }) {
        account_id
      }
    }
  }
`;
type ScheduleRows = {
  triples: Array<{
    predicate_id: string;
    object: { data: string | null } | null;
    positions: Array<{ account_id: string }>;
  }>;
};

/** The quest's window as the enforcer reads it: the schedule triples an enforcer admin holds, verified on chain. */
async function readQuest(id: Hex, entry: Hex): Promise<Quest> {
  const admins = [
    ...new Set([
      getAddress("0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74"),
      getAddress("0x868fE5943fc9F1f515b72601951eFA20B693Daf0"),
    ]),
  ];
  const rows = (await gql(SCHEDULE, {
    questId: id,
    predicates: [config.startsOnId, config.endsOnId],
    admins,
  })) as ScheduleRows; // the query's shape
  const candidates = (predicate: Hex): ScheduleCandidate[] =>
    rows.triples
      .filter(
        (t) =>
          t.predicate_id.toLowerCase() === predicate.toLowerCase() &&
          t.object?.data,
      )
      .flatMap((t) =>
        t.positions.map((p) => ({
          timestamp: t.object?.data ?? "",
          admin: getAddress(p.account_id),
          seconds: Number(t.object?.data),
        })),
      );
  const window = await readDelegationWindow(client, {
    config,
    questId: id,
    candidates: {
      startsOn: candidates(config.startsOnId),
      endsOn: candidates(config.endsOnId),
    },
  });
  if (window.kind !== "scheduled")
    throw new Error(`Quest ${id} has no admin-held schedule`);
  const witness = await readEntryWitness(client, {
    multivault: config.multivault,
    termIds: [entry],
  });
  if (witness.kind !== "ok")
    throw new Error(`No entry witness for ${entry}: ${witness.kind}`);
  return { id, entry, window, entryOf: witness.entryOf };
}

const now = async () => (await client.getBlock()).timestamp;
const iso = (s: bigint) =>
  new Date(Number(s) * 1000).toISOString().replace(".000Z", "Z");

let simQuest: Quest;
let ownQuest: Quest | null = null;
let delegatedQuests: Quest[] = [];
let curveId: bigint;
let minDeposit: bigint;

/** The `i`th quest of `--delegated` (the last one repeats), null when none is named: votes are then simulated. */
const delegatedQuest = (i: number): Quest | null =>
  delegatedQuests[Math.min(i, delegatedQuests.length - 1)] ?? null;
const shares = (who: Address, term: Hex) =>
  client.readContract({
    address: config.multivault,
    abi: multivaultV2Abi,
    functionName: "getShares",
    args: [who, term, curveId],
  });

/** The redemption the app sends for `chain`, built whatever the planners say: to read the enforcer's own verdict. */
const forcedCall = (
  owner: Address,
  chain: SignedDelegation[],
  q: Quest,
  assets: bigint,
): RedeemCall =>
  buildVotesCall({
    multivault: config.multivault,
    curveId,
    voices: [
      {
        chain,
        wallet: owner,
        deposits: [{ termId: q.entry, assets, minShares: 0n }],
      },
    ],
    quest: {
      config,
      questId: q.id,
      entryOf: q.entryOf,
      startsOn: q.window.startsOn,
      endsOn: q.window.endsOn,
    },
  });

/**
 * A delegate's vote for `owner` through `chain`: cast when a quest is named
 * for deposits and its window is open, else simulated and reported blocked
 * with the enforcer's reason. Returns the transaction hash when cast.
 */
async function delegatedVote(
  delegate: PartyName,
  owner: PartyName,
  chain: SignedDelegation[],
  what: string,
  named: Quest | null,
): Promise<Hex> {
  const q = named ?? simQuest;
  const ownerWallet = party(owner).wallet;
  const assets = minDeposit;
  const status = windowStatus(q.window, await now());
  if (!named || status !== "open") {
    const simulated = await simulateRedemption(
      client,
      forcedCall(ownerWallet, chain, q, assets),
    );
    const reason = simulated.ok ? "ok" : simulated.reason;
    note(`${what}: simulated on ${q.id}: ${reason}`);
    if (status !== "open") {
      assert(
        `${what}: the enforcer refuses outside the window`,
        reason.startsWith("OutsideDelegationWindow"),
        reason,
      );
      blocked(
        `${what} needs an open delegation window: ${q.id} delegates ${iso(q.window.opensAt)} .. ${iso(q.window.closesAt)}`,
      );
    }
    assert(`${what}: the redemption simulates`, simulated.ok, reason);
    blocked(`${what}: no quest named for delegated deposits (--delegated)`);
  }
  const before = await shares(ownerWallet, q.entry);
  const delegateBefore = await shares(party(delegate).wallet, q.entry);
  const plan = await planDelegateVote(client, {
    config,
    wallet: party(delegate).wallet,
    slippageBps: SLIPPAGE_BPS,
    deposits: [{ termId: q.entry, assets }],
    questId: q.id,
    entryOf: q.entryOf,
    window: q.window,
    now: await now(),
    carried: [{ chain, owner: ownerWallet }],
  });
  assert(
    `${what}: the planner casts the voice`,
    plan.notCast.length === 0 && !!plan.call,
    JSON.stringify(plan.notCast.map((n) => n.reason)),
  );
  if (!plan.call) throw new Error("No call planned");
  const key = await keyFor(delegate);
  const hash = expectOk(
    await redeemThroughManager(client, {
      chainId: CHAIN_ID,
      call: plan.call,
      key: keyAccount(key),
      submitter: keyOf(key, what),
    }),
    what,
  );
  assert(
    `${what}: shares on ${owner}'s wallet`,
    (await shares(ownerWallet, q.entry)) > before,
  );
  // the delegate may hold its own position on the entry: the vote leaves it as it was
  assert(
    `${what}: ${delegate}'s wallet unchanged`,
    (await shares(party(delegate).wallet, q.entry)) === delegateBefore,
  );
  return hash;
}

/** The resolution's attribution of the delegated votes on the quest since `fromBlock`. */
async function castsOn(q: Quest, owner: PartyName, fromBlock: bigint) {
  const names = PARTY_NAMES;
  const events = await readDelegationEvents(client, {
    multivault: config.multivault,
    enforcer: config.enforcer,
    delegationManager: FRAMEWORK.delegationManager,
    questId: q.id,
    votingAccounts: [party(owner).votingAccount],
    fromBlock,
    toBlock: await client.getBlockNumber(),
  });
  return matchDelegatedCasts({
    delegationManager: FRAMEWORK.delegationManager,
    members: [
      {
        address: party(owner).wallet,
        votingAccount: party(owner).votingAccount,
      },
    ],
    managers: await deriveManagers(
      CHAIN_ID,
      names.map((p) => wallets[p].account.address),
    ),
    questTermIds: [q.entry],
    ...events,
  });
}

// ------------------------------------------------------------------ setup and publication

/** Runs `planSetup`'s steps as the app does, counting the wallet popups (every saver on, ADRs 0056, 0065). */
async function setUp(p: PartyName): Promise<void> {
  const w = wallets[p];
  const address = w.account.address;
  const ctx: SetupContext = {
    config,
    client,
    keys,
    links,
    fromBlock: deployBlock,
  };
  const plan = planSetup(
    await readSetupState(ctx, address),
    DEFAULT_SETUP_OPTIONS,
    AMOUNTS,
  );
  if (plan.kind !== "steps")
    throw new Error(`${p}'s setup is blocked: ${plan.reason}`);
  note(
    `${p}: ${plan.steps.map((s) => s.id).join(", ") || "nothing left"}; ${popupCount(plan.steps)} popups planned`,
  );
  let popups = 0;
  let signedOp: Awaited<ReturnType<typeof signAddSignerUserOp>> | null = null;
  let link: SignedDelegation | null = null;
  for (const s of plan.steps) {
    const st = await readSetupState(ctx, address);
    switch (s.id) {
      case "create-key":
        if (DRY) throw new DrySkip(`${p}: create the browser key`);
        await createAndKeepManagerKey(CHAIN_ID, address, keys);
        break;
      case "sign-add-signer": {
        if (!st.key) throw new Error("No key to add");
        const op = await buildAddSignerUserOp(client, {
          chainId: CHAIN_ID,
          manager: st.manager,
          key: st.key,
          withInitCode: s.withInitCode,
        });
        signedOp = await signAddSignerUserOp(w, op, CHAIN_ID);
        popups++;
        break;
      }
      case "submit-add-signer": {
        const key = await keyFor(p);
        if (!signedOp) throw new Error("Nothing signed to submit");
        if (s.signer === "wallet-tx")
          throw new Error("Both savers on: the key submits");
        expectOk(
          await submitAddSigner({
            chainId: CHAIN_ID,
            op: signedOp,
            submitter: keyOf(key, `${p}: addSigner(key)`),
          }),
          `${p}: addSigner`,
        );
        break;
      }
      case "sign-manager-link": {
        const unsigned = await buildManagerLink({
          config,
          wallet: address,
          capPerQuest: LINK_CAP,
          manager: st.manager,
        });
        link = await signManagerLink(w, unsigned, CHAIN_ID);
        popups++;
        break;
      }
      case "forward-budget":
      case "deploy-voting-account": {
        if (s.signer !== "key") {
          await sendFromWallet(
            w,
            await buildSetupCall(config, st, s.id, AMOUNTS),
            `${p}: ${s.id}`,
          );
          popups++;
          break;
        }
        const sent = await sendKeySetupCall(client, {
          call: await buildKeySetupCall(config, st, s.id, AMOUNTS),
          submitter: keyOf(await keyFor(p), `${p}: ${s.id} (key)`),
        });
        if (!sent.ok)
          throw new Error(
            `${p}: ${s.id} by the key failed: ${sent.message} (re-run to retry)`,
          );
        break;
      }
      default:
        await sendFromWallet(
          w,
          await buildSetupCall(config, st, s.id, AMOUNTS),
          `${p}: ${s.id}`,
        );
        popups++;
    }
  }
  assert(
    `${p}: popups opened = popups planned`,
    popups === popupCount(plan.steps),
    `${popups}`,
  );
  const after = await readSetupState(ctx, address);
  const key = await keyFor(p);
  const dm = await readManagerState(client, {
    dm: after.manager.address,
    wallet: address,
    key: key.address,
  });
  assert(
    `${p}: DA ${after.manager.address} v${after.manager.version} deployed, wallet and key its signers`,
    dm.deployed && dm.walletIsSigner && dm.keyIsSigner,
  );
  assert(
    `${p}: voting account deployed, DEPOSIT approved, funded`,
    after.votingAccountDeployed && after.depositApproved && after.budget > 0n,
  );
  assert(
    `${p}: the key holds its float`,
    after.keyFloat > 0n,
    formatEther(after.keyFloat),
  );
  if (!link)
    throw new Error(
      `${p}: no manager link signed (a live one is already published)`,
    );
  state.parties[p] = {
    wallet: address,
    votingAccount: after.votingAccount,
    manager: after.manager.address,
    version: after.manager.version,
    link,
  };
  save();
}

/**
 * Publishes the party's manager link from its own wallet (the creator stands
 * behind it, ADR 0053), after the Quest publisher's checks, then waits for the
 * indexer's reader to serve it and `activeManager` to pick its DA.
 */
async function publishLink(p: PartyName): Promise<void> {
  const s = party(p);
  const w = wallets[p];
  const publication: ManagerPublication = {
    chainId: CHAIN_ID,
    kind: "manager-link",
    from: s.wallet,
    to: s.wallet,
    delegation: s.link,
  };
  const check = await checkManagerPublication(client, config, publication);
  assert(
    `${p}: the payload is a manager link of this wallet (checkManagerPublication)`,
    check.ok,
    check.ok ? "" : json(check.fault),
  );
  assert(
    `${p}: the wallet signs for it (signsForDelegator)`,
    await signsForDelegator(client, publication, s.wallet),
  );
  const verdict = await checkPublicationThroughManager(published, publication);
  assert(
    `${p}: the publisher's chain check passes (checkPublicationThroughManager)`,
    verdict.ok,
    verdict.ok ? "" : json(verdict.fault),
  );
  if (!predicates.hasDelegationManagerId)
    throw new Error("The manifest names no has delegation manager predicate");
  const plan = await prepareManagerLinkPublication({
    client,
    pin,
    multivault: config.multivault,
    predicateId: predicates.hasDelegationManagerId,
    publication,
  });
  if (plan.kind !== "ready") throw new Error(`${p}: ${plan.reason}`);
  for (const [i, call] of plan.calls.entries())
    await sendFromWallet(
      w,
      call,
      `${p}: publish manager link (${plan.parts[i].kind})`,
    );
  const accountCalls = await prepareAccountLinks({
    client,
    multivault: config.multivault,
    triples: accountLinkTriples({
      predicates,
      wallet: s.wallet,
      votingAccount: s.votingAccount,
    }),
  });
  for (const call of accountCalls)
    await sendFromWallet(w, call, `${p}: (wallet, has voting account, VA)`);
  s.linkTriple = plan.tripleId;
  save();
  const hash = getDelegationHashOffchain(s.link);
  await waitUntil(`${p}'s link on the indexer`, async () =>
    (await links.managerLinksOf(s.wallet)).some(
      (l) => getDelegationHashOffchain(l) === hash,
    ),
  );
  const active = await activeManager({ config, client, links }, s.wallet);
  assert(
    `${p}: activeManager reads the published link, DA v${s.version}`,
    active.kind === "linked" &&
      isAddressEqual(active.manager.address, s.manager),
    active.kind,
  );
  note(`${p}: triple ${plan.tripleId}`);
}

/** The signer's wallet publishes its delegation or relay as `(L, delegates to, to)` (ADR 0041), as it does when the Quest publisher is unavailable. */
async function publishClaim(
  p: PartyName,
  publication: ManagerPublication,
): Promise<void> {
  const plan = await prepareManagerPublication({
    client,
    pin,
    multivault: config.multivault,
    predicateId: published.predicateId,
    publication,
  });
  if (plan.kind !== "ready") throw new Error(`${p}: ${plan.reason}`);
  for (const [i, call] of plan.calls.entries())
    await sendFromWallet(
      wallets[p],
      call,
      `${p}: publish ${publication.kind} (${plan.parts[i].kind})`,
    );
  note(`${p}: ${publication.kind} triple ${plan.tripleId}`);
}

// ------------------------------------------------------------------ fresh setup with every saver (ADR 0065)

/** ADR 0056's savers and ADR 0065's: 4 popups for a fresh wallet (the defaults since this run, kept explicit). */
const ALL_SAVERS: SetupOptions = {
  floatFirst: true,
  deployByInitCode: true,
  keyDeploysVotingAccount: true,
  oneTransfer: true,
};
const ownerAbi = parseAbi(["function owner() view returns (address)"]);

type FreshParty = {
  n: number;
  wallet: Address;
  votingAccount: Address;
  manager: Address;
  link: SignedDelegation;
};
let fresh: FreshParty | null = null;

/**
 * Sets up OWS wallet `n` from scratch as the app does, every saver on: the
 * wallet transactions and signatures are counted as popups, the key's own
 * transactions are not. The manager link is kept, as the browser keeps it.
 */
async function setUpFresh(n: number): Promise<void> {
  const w = owsWallet(n);
  const address = w.account.address;
  await selfTest([w]);
  const [va, dm] = [
    await deriveVotingAccount(CHAIN_ID, address),
    await deriveDelegationAccount(CHAIN_ID, address, 1),
  ];
  const code = async (a: Address) =>
    ((await client.getCode({ address: a })) ?? "0x") !== "0x";
  const kept = state.fresh?.[String(n)];
  if (!kept)
    assert(
      `wallet ${n}: voting account ${va.address} and DA v1 ${dm.address} have no code`,
      !(await code(va.address)) && !(await code(dm.address)),
    );
  const ctx: SetupContext = {
    config,
    client,
    keys,
    links,
    fromBlock: deployBlock,
  };
  const plan = planSetup(
    await readSetupState(ctx, address),
    ALL_SAVERS,
    AMOUNTS,
  );
  if (plan.kind !== "steps")
    throw new Error(`wallet ${n}'s setup is blocked: ${plan.reason}`);
  note(
    `wallet ${n}: ${plan.steps.map((s) => `${s.id} (${s.signer})`).join(", ")}; ${popupCount(plan.steps)} popups planned`,
  );
  let popups = 0;
  let signedOp: Awaited<ReturnType<typeof signAddSignerUserOp>> | null = null;
  let link: SignedDelegation | null = null;
  const keyOfWallet = async (): Promise<ManagerKey> => {
    const key = await loadManagerKey(CHAIN_ID, address, keys);
    if (!key) throw new Error(`wallet ${n} has no manager key`);
    return key;
  };
  for (const s of plan.steps) {
    const st = await readSetupState(ctx, address);
    switch (s.id) {
      case "create-key":
        if (DRY) throw new DrySkip(`wallet ${n}: create the browser key`);
        await createAndKeepManagerKey(CHAIN_ID, address, keys);
        break;
      case "forward-budget":
      case "deploy-voting-account": {
        if (s.signer !== "key") {
          await sendFromWallet(
            w,
            await buildSetupCall(config, st, s.id, AMOUNTS),
            `wallet ${n}: ${s.id}`,
          );
          popups++;
          break;
        }
        const key = await keyOfWallet();
        const call = await buildKeySetupCall(config, st, s.id, AMOUNTS);
        const sent = await sendKeySetupCall(client, {
          call,
          submitter: keyOf(key, `wallet ${n}: ${s.id} (key)`),
        });
        if (!sent.ok)
          throw new Error(
            `wallet ${n}: ${s.id} by the key failed: ${sent.message} (re-run to retry)`,
          );
        break;
      }
      case "sign-add-signer": {
        if (!st.key) throw new Error("No key to add");
        const op = await buildAddSignerUserOp(client, {
          chainId: CHAIN_ID,
          manager: st.manager,
          key: st.key,
          withInitCode: s.withInitCode,
        });
        signedOp = await signAddSignerUserOp(w, op, CHAIN_ID);
        popups++;
        break;
      }
      case "submit-add-signer": {
        const key = await keyOfWallet();
        if (!signedOp) throw new Error("Nothing signed to submit");
        if (s.signer === "wallet-tx")
          throw new Error("Every saver on: the key submits");
        expectOk(
          await submitAddSigner({
            chainId: CHAIN_ID,
            op: signedOp,
            submitter: keyOf(key, `wallet ${n}: addSigner(key)`),
          }),
          `wallet ${n}: addSigner`,
        );
        break;
      }
      case "sign-manager-link": {
        const unsigned = await buildManagerLink({
          config,
          wallet: address,
          capPerQuest: LINK_CAP,
          manager: st.manager,
        });
        link = await signManagerLink(w, unsigned, CHAIN_ID);
        popups++;
        break;
      }
      default:
        await sendFromWallet(
          w,
          await buildSetupCall(config, st, s.id, AMOUNTS),
          `wallet ${n}: ${s.id}`,
        );
        popups++;
    }
  }
  assert(
    `wallet ${n}: popups opened = popups planned`,
    popups === popupCount(plan.steps),
    `${popups}`,
  );
  if (!kept)
    assert(
      `wallet ${n}: 4 popups for a fresh wallet`,
      popups === 4,
      `${popups}`,
    );
  const after = await readSetupState(ctx, address);
  const key = await keyOfWallet();
  const owner = await client.readContract({
    address: after.votingAccount,
    abi: ownerAbi,
    functionName: "owner",
  });
  assert(
    `wallet ${n}: the key-deployed voting account ${after.votingAccount} is owned by the wallet`,
    isAddressEqual(owner, address),
    owner,
  );
  const managerState = await readManagerState(client, {
    dm: after.manager.address,
    wallet: address,
    key: key.address,
  });
  assert(
    `wallet ${n}: DA ${after.manager.address} deployed, wallet and key its signers`,
    managerState.deployed &&
      managerState.walletIsSigner &&
      managerState.keyIsSigner,
  );
  assert(
    `wallet ${n}: DEPOSIT approved, the budget on the voting account`,
    after.depositApproved && after.budget === AMOUNTS.budget,
    formatEther(after.budget),
  );
  assert(
    `wallet ${n}: the key keeps a float`,
    after.keyFloat > 0n,
    formatEther(after.keyFloat),
  );
  const signed = link ?? kept?.link;
  if (!signed) throw new Error(`wallet ${n}: no manager link signed`);
  fresh = {
    n,
    wallet: address,
    votingAccount: after.votingAccount,
    manager: after.manager.address,
    link: signed,
  };
  state.fresh = { ...state.fresh, [String(n)]: fresh };
  save();
}

/** One own vote through the fresh wallet's delegation account, its link read from this browser (not yet published). */
async function freshOwnVote(): Promise<void> {
  const f = fresh ?? (SETUP_FRESH ? state.fresh?.[SETUP_FRESH] : undefined);
  if (!f)
    throw DRY
      ? new DrySkip("the fresh setup")
      : new Error("The fresh wallet is not set up");
  if (!ownQuest) return blocked("no quest named for the own vote (--own-vote)");
  const q = ownQuest;
  const local: ManagerLinkReader = {
    managerLinksOf: async (wallet) =>
      isAddressEqual(wallet, f.wallet) ? [f.link] : [],
  };
  const plan = await planOwnVote(
    { config, client, links: local, storage: keys },
    {
      wallet: f.wallet,
      questId: q.id,
      entryOf: q.entryOf,
      slippageBps: SLIPPAGE_BPS,
      entries: [{ termId: q.entry, side: "for", amount: minDeposit }],
    },
  );
  assert(
    "the own vote goes through the DA",
    plan.kind === "manager",
    plan.kind === "blocked"
      ? json(plan.blocked)
      : plan.kind === "wallet"
        ? plan.reason
        : plan.kind,
  );
  if (plan.kind !== "manager") return;
  const before = await shares(f.wallet, q.entry);
  const budget = await client.getBalance({ address: f.votingAccount });
  const key = await loadManagerKey(CHAIN_ID, f.wallet, keys);
  if (!key) throw new Error("No manager key");
  expectOk(
    await castOwnVote(client, {
      chainId: CHAIN_ID,
      plan,
      submitter: keyOf(key, `wallet ${f.n}: own vote`),
    }),
    "own vote",
  );
  assert(`shares on wallet ${f.n}`, (await shares(f.wallet, q.entry)) > before);
  assert(
    `paid by wallet ${f.n}'s voting account`,
    (await client.getBalance({ address: f.votingAccount })) ===
      budget - minDeposit,
  );
}

// ------------------------------------------------------------------ run

async function main(): Promise<void> {
  if ((await client.getChainId()) !== 13579)
    throw new Error("Not testnet 13579: refusing to run");
  if (!SETUP_FRESH) await selfTest(Object.values(wallets));
  ({ defaultCurveId: curveId } = await client.readContract({
    address: config.multivault,
    abi: multivaultV2Abi,
    functionName: "getBondingCurveConfig",
  }));
  ({ minDeposit } = await client.readContract({
    address: config.multivault,
    abi: multivaultV2Abi,
    functionName: "getGeneralConfig",
  }));
  simQuest = await readQuest(SIMULATION_QUEST.id, SIMULATION_QUEST.entry);
  log(
    `simulation quest ${simQuest.id}: delegates ${iso(simQuest.window.opensAt)} .. ${iso(simQuest.window.closesAt)} (${windowStatus(simQuest.window, await now())})`,
  );
  if (OWN_VOTE) ownQuest = await readQuest(OWN_VOTE.id, OWN_VOTE.entry);
  delegatedQuests = await Promise.all(
    DELEGATED.map((q) => readQuest(q.id, q.entry)),
  );
  for (const q of [ownQuest, ...delegatedQuests]) {
    if (q)
      log(
        `quest ${q.id} entry ${q.entry}: delegates ${iso(q.window.opensAt)} .. ${iso(q.window.closesAt)} (${windowStatus(q.window, await now())})`,
      );
  }
  if (SETUP_FRESH) {
    const n = Number(SETUP_FRESH);
    // 11 is reserved for the Quest publisher
    if (!Number.isInteger(n) || !((n >= 1 && n <= 10) || n === 12 || n === 13))
      throw new Error(
        "--setup-fresh takes an OWS wallet number 1..10, 12 or 13",
      );
    await step(
      "F1",
      `setup of wallet ${n} from scratch, every popup saver (ADRs 0056, 0065)`,
      () => setUpFresh(n),
    );
    await step(
      "F2",
      `wallet ${n}'s own vote through its delegation account`,
      freshOwnVote,
    );
    return;
  }
  const startBlock = await client.getBlockNumber();

  for (const p of PARTY_NAMES) {
    await step(
      `1${p}`,
      `setup of ${p} (wallet ${PARTIES[p]}), every popup saver`,
      () => setUp(p),
    );
  }
  for (const p of PARTY_NAMES) {
    await step(`2${p}`, `${p}'s manager link published, its DA active`, () =>
      publishLink(p),
    );
  }

  for (const p of PARTY_NAMES) {
    await step(
      `3${p}`,
      `${p}’s own vote through its manager link (no window, ADR 0033)`,
      async () => {
        const o = party(p);
        const q = ownQuest ?? simQuest;
        const plan = await planOwnVote(
          { config, client, links, storage: keys },
          {
            wallet: o.wallet,
            questId: q.id,
            entryOf: q.entryOf,
            slippageBps: SLIPPAGE_BPS,
            entries: [{ termId: q.entry, side: "for", amount: minDeposit }],
          },
        );
        // `blocked` is the counter-stake check: the wallet holds the other side (or the line is below the minimum)
        assert(
          "the own vote goes through the DA",
          plan.kind === "manager",
          plan.kind === "blocked"
            ? json(plan.blocked)
            : plan.kind === "wallet"
              ? plan.reason
              : plan.kind,
        );
        if (plan.kind !== "manager") return;
        const simulated = await simulateRedemption(client, plan.call);
        assert(
          "the DA’s redemption simulates",
          simulated.ok,
          simulated.ok ? "" : simulated.reason,
        );
        if (!ownQuest)
          blocked(
            `no quest named for own votes (--own-vote): simulated on ${q.id}, not cast`,
          );
        const before = await shares(o.wallet, q.entry);
        const budget = await client.getBalance({ address: o.votingAccount });
        const key = await keyFor(p);
        const hash = expectOk(
          await castOwnVote(client, {
            chainId: CHAIN_ID,
            plan,
            submitter: keyOf(key, `${p}: own vote`),
          }),
          `${p}’s own vote`,
        );
        assert(
          `shares on ${p}’s wallet`,
          (await shares(o.wallet, q.entry)) > before,
        );
        assert(
          `paid by ${p}’s voting account`,
          (await client.getBalance({ address: o.votingAccount })) ===
            budget - minDeposit,
        );
        assert(
          `none on ${p}’s voting account`,
          (await shares(o.votingAccount, q.entry)) === 0n,
        );
        const cast = signalCast(
          {
            deposit: {
              sender_id: o.votingAccount,
              receiver_id: o.wallet,
              receiver: null,
            },
          },
          (await readRedemptions(client, [hash]))[hash.toLowerCase()],
          await deriveManagers(
            CHAIN_ID,
            PARTY_NAMES.map((x) => wallets[x].account.address),
          ),
        );
        assert("signalCast reads it as own", cast.kind === "own", json(cast));
      },
    );
  }

  await step(
    "4a",
    "A delegates to B, B relays to C; both published, the publisher’s checks pass",
    async () => {
      const [a, b, c] = [party("A"), party("B"), party("C")];
      const [ka, kb] = [await keyFor("A"), await keyFor("B")];
      // a pair revoked by an earlier run's steps 5 and 7 is replaced by a fresh one to B's active DA
      const stale =
        state.delegations.aToB &&
        (await isDisabled(
          client,
          getDelegationHashOffchain(state.delegations.aToB),
        ));
      if (!state.delegations.aToB || stale) {
        const aToB = await signDelegationWithKey(
          ka,
          buildDelegation({
            config,
            managerLink: a.link,
            delegateManager: b.manager,
            delegateLink: await delegateLink("B"),
            domainId: config.collectionId,
            capPerQuest: DELEGATION_CAP,
          }),
          CHAIN_ID,
        );
        const bToC = await signDelegationWithKey(
          kb,
          buildRelay({
            config,
            parent: aToB,
            carrierManager: b.manager,
            nextManager: c.manager,
            delegateLink: await delegateLink("C"),
            capPerQuest: RELAY_CAP,
          }),
          CHAIN_ID,
        );
        delete state.delegations.aToBPublished;
        delete state.delegations.bToCPublished;
        state.delegations.aToB = aToB;
        state.delegations.bToC = bToC;
        save();
      }
      const [aToB, bToC] = [delegation("aToB"), delegation("bToC")];
      const toB: ManagerPublication = {
        chainId: CHAIN_ID,
        kind: "delegation",
        from: a.wallet,
        to: b.wallet,
        delegation: aToB,
      };
      const toC: ManagerPublication = {
        chainId: CHAIN_ID,
        kind: "relay",
        from: b.wallet,
        to: c.wallet,
        delegation: bToC,
      };
      assert(
        "A’s key signs for A’s DA",
        await signsForDelegator(client, toB, keyAccount(ka).address),
      );
      assert(
        "B’s key signs for B’s DA",
        await signsForDelegator(client, toC, keyAccount(kb).address),
      );
      const toBVerdict = await checkPublicationThroughManager(published, toB);
      assert(
        "the delegation passes the publisher’s checks",
        toBVerdict.ok,
        toBVerdict.ok ? "" : json(toBVerdict.fault),
      );
      if (!state.delegations.aToBPublished) {
        const early = await checkPublicationThroughManager(published, toC);
        assert(
          "the relay of an unpublished delegation: parent-missing",
          !early.ok && early.fault.kind === "parent-missing",
          json(early),
        );
        await publishClaim("A", toB);
        state.delegations.aToBPublished = aToB;
        save();
      }
      const toCVerdict = await waitUntil(
        "the published delegation on the indexer",
        async () => {
          const v = await checkPublicationThroughManager(published, toC);
          return v.ok ? v : null;
        },
      );
      assert(
        "the relay passes the publisher’s checks once its parent is published",
        toCVerdict.ok,
      );
      if (!state.delegations.bToCPublished) {
        await publishClaim("B", toC);
        state.delegations.bToCPublished = bToC;
        save();
      }
    },
  );

  await step(
    "4b",
    "B votes A’s voice; C votes it through B’s relay; the resolution credits B and C",
    async () => {
      const [aToB, bToC, aLink] = [
        delegation("aToB"),
        delegation("bToC"),
        party("A").link,
      ];
      const [q1, q2] = [delegatedQuest(0), delegatedQuest(1)];
      const bHash = await delegatedVote(
        "B",
        "A",
        [aToB, aLink],
        "B votes A (2 links)",
        q1,
      );
      const cast = signalCast(
        {
          deposit: {
            sender_id: party("A").votingAccount,
            receiver_id: party("A").wallet,
            receiver: null,
          },
        },
        (await readRedemptions(client, [bHash]))[bHash.toLowerCase()],
        await deriveManagers(
          CHAIN_ID,
          PARTY_NAMES.map((p) => wallets[p].account.address),
        ),
      );
      assert(
        "signalCast credits B",
        cast.kind === "delegated" &&
          !!cast.delegate &&
          isAddressEqual(cast.delegate, party("B").wallet),
        json(cast),
      );
      if (q1 && q2 && q1.id === q2.id) {
        // one delegation votes once per quest, whoever redeems it below (spec ADR 0004)
        const again = await simulateRedemption(
          client,
          forcedCall(party("A").wallet, [bToC, aToB, aLink], q2, minDeposit),
        );
        assert(
          "C through B’s relay on the same quest: DelegationAlreadyUsed",
          !again.ok && again.reason.startsWith("DelegationAlreadyUsed"),
          again.ok ? "ok" : again.reason,
        );
      } else {
        await delegatedVote(
          "C",
          "A",
          [bToC, aToB, aLink],
          "C votes A through B’s relay (3 links)",
          q2,
        );
      }
      if (!q1 || !q2) return;
      const onQ1 = await castsOn(q1, "A", startBlock);
      assert(
        "matchDelegatedCasts credits B on the first quest",
        onQ1.some((x) => isAddressEqual(x.delegate, party("B").wallet)),
        json(onQ1),
      );
      if (q1.id !== q2.id) {
        const onQ2 = await castsOn(q2, "A", startBlock);
        assert(
          "matchDelegatedCasts credits C on the second quest",
          onQ2.some((x) => isAddressEqual(x.delegate, party("C").wallet)),
          json(onQ2),
        );
      }
    },
  );

  await step(
    "5",
    "B revokes its relay, then disables its manager link",
    async () => {
      const [a, b] = [party("A"), party("B")];
      const [aToB, bToC] = [delegation("aToB"), delegation("bToC")];
      const kb = await keyFor("B");
      if (!(await isDisabled(client, getDelegationHashOffchain(bToC)))) {
        expectOk(
          await revokeDelegation(client, {
            chainId: CHAIN_ID,
            manager: b.manager,
            delegation: bToC,
            key: keyAccount(kb),
            submitter: keyOf(kb, "B revokes its relay"),
          }),
          "B revokes its relay",
        );
      }
      assert(
        "the relay is disabled on the DelegationManager",
        await isDisabled(client, getDelegationHashOffchain(bToC)),
      );
      const cTry = await simulateRedemption(
        client,
        forcedCall(
          a.wallet,
          [bToC, aToB, a.link],
          delegatedQuest(0) ?? simQuest,
          minDeposit,
        ),
      );
      assert(
        "C’s vote through it: CannotUseADisabledDelegation",
        !cTry.ok && cTry.reason === "CannotUseADisabledDelegation",
        cTry.ok ? "ok" : cTry.reason,
      );

      if (!(await isDisabled(client, getDelegationHashOffchain(b.link)))) {
        expectOk(
          await revokeManagerLink(client, {
            chainId: CHAIN_ID,
            link: b.link,
            wallet: wallets.B,
            submitter: keyOf(kb, "B disables its manager link (wallet-signed)"),
          }),
          "B disables its manager link",
        );
      }
      const active = await activeManager({ config, client, links }, b.wallet);
      assert(
        "B’s active delegation account falls back to the default",
        active.kind === "default",
        active.kind,
      );
      const bTry = await simulateRedemption(
        client,
        forcedCall(
          a.wallet,
          [aToB, a.link],
          delegatedQuest(0) ?? simQuest,
          minDeposit,
        ),
      );
      const expected = `DelegateLinkDisabled(${await delegateLink("B")})`;
      assert(
        "B’s vote of A: DelegateLinkDisabled",
        !bTry.ok && bTry.reason === expected,
        bTry.ok ? "ok" : bTry.reason,
      );
    },
  );

  await step(
    "6",
    "D loses its key: replaced in one batch, the old signature void, re-signed with the same hash",
    async () => {
      const [d, e, f] = [party("D"), party("E"), party("F")];
      const ke = await keyFor("E");
      if (!state.delegations.dToE) {
        const kd = await keyFor("D");
        state.delegations.dToE = await signDelegationWithKey(
          kd,
          buildDelegation({
            config,
            managerLink: d.link,
            delegateManager: e.manager,
            delegateLink: await delegateLink("E"),
            domainId: config.collectionId,
            capPerQuest: DELEGATION_CAP,
          }),
          CHAIN_ID,
        );
        state.delegations.eToF = await signDelegationWithKey(
          ke,
          buildRelay({
            config,
            parent: state.delegations.dToE,
            carrierManager: e.manager,
            nextManager: f.manager,
            delegateLink: await delegateLink("F"),
          }),
          CHAIN_ID,
        );
        save();
      }
      const [dToE, eToF] = [delegation("dToE"), delegation("eToF")];
      const dm = await managerOf("D");
      const recoveryCtx = { config, client, keys, links };

      if (!state.keys[`other:${d.wallet}`]) {
        // another device's key on D's DA, added by a wallet-signed addSigner
        const kd = await keyFor("D");
        const other = createManagerKey();
        state.keys[`other:${d.wallet}`] = other.address;
        save();
        const op = await buildAddSignerUserOp(client, {
          chainId: CHAIN_ID,
          manager: dm,
          key: other.address,
          withInitCode: false,
        });
        expectOk(
          await submitAddSigner({
            chainId: CHAIN_ID,
            op: await signAddSignerUserOp(wallets.D, op, CHAIN_ID),
            submitter: keyOf(kd, "D: addSigner(other device)"),
          }),
          "addSigner",
        );
      }
      const otherKey = getAddress(state.keys[`other:${d.wallet}`]);

      const done = !!state.delegations.dToEResigned;
      const lost = state.keys[`lost:${d.wallet}`];
      const oldKey = lost
        ? getAddress(lost)
        : ((await loadManagerKey(CHAIN_ID, d.wallet, keys))?.address ?? null);
      if (!oldKey) throw new Error("No key of D to lose");
      if (
        !done &&
        (await detectRecovery(recoveryCtx, d.wallet)).kind === "healthy" &&
        !(await loadPendingManagerKey(CHAIN_ID, d.wallet, keys))
      ) {
        state.keys[`lost:${d.wallet}`] = oldKey;
        await deleteManagerKey(CHAIN_ID, d.wallet, keys); // the browser storage is cleared
      }
      const before = await detectRecovery(recoveryCtx, d.wallet);
      if (before.kind === "no-key") {
        const listed = await listManagerKeys(client, dm, {
          fromBlock: deployBlock,
        });
        note(`D’s DA keys: ${listed.map((k) => k.address).join(", ")}`);
        assert(
          "the lost key and the other device’s key are listed",
          [oldKey, otherKey].every((k) =>
            listed.some((l) => isAddressEqual(l.address, k)),
          ),
        );
        const newKey =
          (await loadPendingManagerKey(CHAIN_ID, d.wallet, keys)) ??
          (await prepareNewKey(CHAIN_ID, d.wallet, keys));
        if ((await client.getBalance({ address: newKey.address })) === 0n) {
          await sendFromWallet(
            wallets.D,
            { to: newKey.address, value: AMOUNTS.float },
            "D: float to the new key",
          );
        }
        const remove = [oldKey, otherKey];
        assert(
          "the plan replaces and removes",
          planKeyReplacement(before, newKey.address, remove).kind ===
            "replace-and-remove",
        );
        const recovered = await recoverKey({
          ctx: recoveryCtx,
          client,
          wallet: wallets.D,
          state: before,
          newKey,
          remove,
          submitter: keyOf(
            newKey,
            "D: replaceSigner + removeSigner (wallet-signed)",
          ),
        });
        expectOk(recovered, "recoverKey");
      } else note(`recovery state before: ${before.kind}`);
      const healthy = await detectRecovery(recoveryCtx, d.wallet);
      assert(
        "D’s recovery is healthy",
        healthy.kind === "healthy",
        healthy.kind,
      );
      const newKey = await keyFor("D");
      const after = await listManagerKeys(client, dm, {
        thisDeviceKey: newKey.address,
      });
      assert(
        "the lost and other keys are no longer signers",
        after.every(
          (k) =>
            !isAddressEqual(k.address, oldKey) &&
            !isAddressEqual(k.address, otherKey),
        ),
      );
      assert(
        "the new key is this device’s",
        after.some(
          (k) => k.thisDevice && isAddressEqual(k.address, newKey.address),
        ),
      );

      const q = delegatedQuest(0) ?? simQuest;
      const refused = await simulateRedemption(
        client,
        forcedCall(d.wallet, [eToF, dToE, d.link], q, minDeposit),
      );
      assert(
        "F’s vote under the old signature: InvalidERC1271Signature",
        !refused.ok && refused.reason === "InvalidERC1271Signature",
        refused.ok ? "ok" : refused.reason,
      );

      let resigned = state.delegations.dToEResigned;
      if (!resigned) {
        const plan = await planResign(
          { config, client },
          { manager: d.manager, signed: [dToE] },
        );
        assert(
          "nothing skipped in the re-sign plan",
          plan.skipped.length === 0,
          json(plan.skipped),
        );
        [resigned] = await runResign(newKey, CHAIN_ID, plan);
      }
      assert(
        "the re-signed delegation keeps its hash",
        getDelegationHashOffchain(resigned) === getDelegationHashOffchain(dToE),
      );
      assert("with a new signature", resigned.signature !== dToE.signature);
      state.delegations.dToEResigned = resigned;
      save();
      await delegatedVote(
        "F",
        "D",
        [eToF, resigned, d.link],
        "F votes D through E’s relay below the re-signed delegation",
        delegatedQuest(0),
      );
    },
  );

  await step(
    "7",
    "B moves to DA v2 (initCode deploy); A follows: revoked, re-signed to v2, which votes",
    async () => {
      const [a, b] = [party("A"), party("B")];
      const kb = await keyFor("B");
      const ka = await keyFor("A");
      const v2 = await deriveDelegationAccount(CHAIN_ID, b.wallet, 2);
      if (
        !(
          await readManagerState(client, {
            dm: v2.address,
            wallet: b.wallet,
            key: kb.address,
          })
        ).keyIsSigner
      ) {
        const deployed = !!(await client.getCode({ address: v2.address }));
        const op = await buildAddSignerUserOp(client, {
          chainId: CHAIN_ID,
          manager: v2,
          key: kb.address,
          withInitCode: !deployed,
        });
        expectOk(
          await submitAddSigner({
            chainId: CHAIN_ID,
            op: await signAddSignerUserOp(wallets.B, op, CHAIN_ID),
            submitter: keyOf(kb, "B: DA v2 deployed by initCode + addSigner"),
          }),
          "addSigner on v2",
        );
      }
      const v2State = await readManagerState(client, {
        dm: v2.address,
        wallet: b.wallet,
        key: kb.address,
      });
      assert(
        `B’s DA v2 ${v2.address} deployed, wallet and key its signers`,
        v2State.deployed && v2State.walletIsSigner && v2State.keyIsSigner,
      );
      if (b.version !== 2) {
        const link = await signManagerLink(
          wallets.B,
          await buildManagerLink({
            config,
            wallet: b.wallet,
            capPerQuest: LINK_CAP,
            manager: v2,
          }),
          CHAIN_ID,
        );
        state.parties.B = {
          ...b,
          manager: v2.address,
          version: 2,
          link,
          linkTriple: undefined,
        };
        save();
      }
      if (!state.parties.B?.linkTriple) await publishLink("B");
      const active = await activeManager({ config, client, links }, b.wallet);
      assert(
        "B’s active delegation account is v2",
        active.kind === "linked" && active.manager.version === 2,
        active.kind,
      );

      const aToB = state.delegations.aToBFollowed ?? delegation("aToB");
      const ctx = { config, client, links, managerLink: a.link };
      let followed = state.delegations.aToBv2;
      if (!followed) {
        const plan = await planFollow(ctx, [
          { delegation: aToB, delegateWallet: b.wallet },
        ]);
        assert(
          "the follow plan follows A’s delegation",
          plan.map((x) => x.kind).join() === "follow",
          plan.map((x) => x.kind).join(),
        );
        const [outcome] = await runFollow(ctx, plan, {
          key: ka,
          submitter: keyOf(ka, "A follows: revokes its delegation to B v1"),
          enabled: true,
        });
        if (outcome.kind !== "followed")
          throw new Error(`Follow did not run: ${json(outcome)}`);
        followed = outcome.signed;
        state.delegations.aToBv2 = followed;
        state.delegations.aToBFollowed = aToB;
        save();
      }
      assert(
        "the old delegation is disabled",
        await isDisabled(client, getDelegationHashOffchain(aToB)),
      );
      assert(
        "the new one names B’s DA v2",
        isAddressEqual(followed.delegate, v2.address),
      );
      await delegatedVote(
        "B",
        "A",
        [followed, a.link],
        "B v2 votes A (followed delegation)",
        delegatedQuest(2),
      );
    },
  );
}

function report(): void {
  log("\n== summary");
  for (const r of results)
    log(
      `${r.status.toUpperCase().padEnd(8)} ${r.id}. ${r.title}${r.txs.length ? ` (${r.txs.length} tx)` : ""}`,
    );
  if (STATE_FILE && !DRY)
    writeFileSync(`${STATE_FILE}.report.json`, json(results));
}

try {
  await main();
} finally {
  report();
}
if (results.some((r) => r.status === "fail")) process.exit(1);
