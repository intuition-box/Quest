import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
/**
 * What the testnet runs share (`scenarios-testnet.ts`; `e2e-testnet.ts` still keeps its own copy):
 * the chain, the enforcer's deployment, the indexer and pin API, the OWS
 * wallets (signing only through OWS `signHash`, at the account's own HD
 * index), the state file and the step machinery (results, assertions,
 * blocked and dry-run stops, transaction records).
 *
 * Intuition TESTNET 13579 only: `assertTestnet` refuses any other chain.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  hashMessage,
  hashTypedData,
  http,
  isAddressEqual,
  keccak256,
  recoverAddress,
  serializeTransaction,
  toHex,
  type Account,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { toAccount } from "viem/accounts";

import type { ManagerLinkReader } from "../src/delegation/active-manager";
import {
  readDelegationWindow,
  type DelegationWindow,
} from "../src/delegation/delegation-window";
import { keyAccount, type ManagerKey } from "../src/delegation/manager-key";
import type { KeyStorage } from "../src/delegation/manager-key-store";
import { resolveDelegatesTo } from "../src/delegation/publication";
import {
  managerLinkReader,
  type PublishedContext,
} from "../src/delegation/published-delegations";
import {
  questVoteEnforcerDeployment,
  readEntryWitness,
  type QuestVoteEnforcerConfig,
} from "../src/delegation/quest-vote-enforcer";
import { keySubmitter, type Submitter } from "../src/delegation/user-operation";
import type { WalletCall } from "../src/delegation/voting-account";
import { INTUITION_NETWORKS } from "../src/intuition/network";
import type { GraphqlRequest, ScheduleCandidate } from "../src/quests/schedule";

// ------------------------------------------------------------------ command line

/** The `--name=value` flags, `--dry-run`, `--state=` and `--only=` every run takes. */
export function cliFlags(argv: readonly string[]) {
  const flag = (name: string) =>
    argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  return {
    flag,
    dry: argv.includes("--dry-run"),
    stateFile: flag("state"),
    only: flag("only")?.split(","),
  };
}

// ------------------------------------------------------------------ chain, indexer, pin

const NETWORK = INTUITION_NETWORKS.testnet;
const CHAIN: Chain = NETWORK.chain;
export const CHAIN_ID = CHAIN.id;
export const RPC = CHAIN.rpcUrls.default.http[0];
const GRAPHQL = NETWORK.graphqlUrl;
const PIN_API = "https://pin.intuition.systems/v1/graphql";
const PREFIX = process.env.OWS_PREFIX ?? "trust-testing-account";
export const SLIPPAGE_BPS = 100n;

export const json = (v: unknown) =>
  JSON.stringify(
    v,
    (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x),
    2,
  );
const revive = (text: string): unknown =>
  JSON.parse(text, (_k, x: unknown) =>
    typeof x === "string" && /^\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x,
  );

/** No block-number cache: a log scan's upper bound must include the block just mined. */
export const client: PublicClient = createPublicClient({
  chain: CHAIN,
  transport: http(RPC, { retryCount: 3 }),
  cacheTime: 0,
});

export async function assertTestnet(): Promise<void> {
  if ((await client.getChainId()) !== 13579)
    throw new Error("Not testnet 13579: refusing to run");
}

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
export const config: QuestVoteEnforcerConfig = deployment.config;
export const { deployBlock, predicates } = deployment;
export const publisher = deployment.publisher;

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

export async function pin(thing: {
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

/** The publications the indexer serves, as the app reads them: `delegates to` and the manager links (ADR 0053). */
export async function publishedContext(): Promise<{
  published: PublishedContext;
  links: ManagerLinkReader;
}> {
  const delegatesTo = await resolveDelegatesTo(gql);
  if (delegatesTo.kind !== "found")
    throw new Error('No "delegates to" predicate on 13579');
  const published: PublishedContext = {
    gql,
    client,
    config,
    predicateId: delegatesTo.predicateId,
    managerPredicateId: predicates.hasDelegationManagerId,
    publisher,
  };
  return { published, links: managerLinkReader(published) };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function waitUntil<T>(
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

export const now = async () => (await client.getBlock()).timestamp;
export const iso = (s: bigint) =>
  new Date(Number(s) * 1000).toISOString().replace(".000Z", "Z");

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

export type Wallet = WalletClient<Transport, Chain, Account>;

/** An OWS wallet as a viem account: every signature is OWS `signHash` of the digest viem computes. */
export function owsWallet(n: number): Wallet {
  const name = `${PREFIX}${n}`;
  const found = ows.listWallets().find((w) => w.name === name);
  const evm = found?.accounts.find((a) => a.chainId.startsWith("eip155:"));
  if (!evm) throw new Error(`OWS wallet ${name} not found`);
  // the test wallets share one mnemonic: OWS signs at the account's own HD index (account n = index n - 1)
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
export async function selfTest(wallets: Wallet[]): Promise<void> {
  for (const w of wallets) {
    const hash = keccak256(toHex(`quest-e2e ${w.account.address}`));
    const signature = await w.account.sign?.({ hash });
    if (!signature) throw new Error("OWS bridge: no raw signer");
    const who = await recoverAddress({ hash, signature });
    if (!isAddressEqual(who, w.account.address))
      throw new Error(`OWS signs as ${who}, expected ${w.account.address}`);
  }
  console.log(
    `OWS self-test: ${wallets.length} wallets sign as their own address`,
  );
}

// ------------------------------------------------------------------ quests

/** The quest's delegate window as the enforcer reads it, and its entries' witness. */
export type Quest = {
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

/** The enforcer's admins on 13579 (`deployments/13579.json`): whichever holds a quest's schedule atoms. */
const SCHEDULE_ADMINS = [
  getAddress("0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74"),
  getAddress("0x868fE5943fc9F1f515b72601951eFA20B693Daf0"),
];

/** The quest's window as the enforcer reads it: the schedule triples an enforcer admin holds, verified on chain. */
export async function readQuest(
  id: Hex,
  entry: Hex,
  more: readonly Hex[] = [],
): Promise<Quest> {
  const rows = (await gql(SCHEDULE, {
    questId: id,
    predicates: [config.startsOnId, config.endsOnId],
    admins: SCHEDULE_ADMINS,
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
    termIds: [entry, ...more],
  });
  if (witness.kind !== "ok")
    throw new Error(`No entry witness for ${entry}: ${witness.kind}`);
  return { id, entry, window, entryOf: witness.entryOf };
}

// ------------------------------------------------------------------ results, state, steps

export type Tx = { what: string; hash: Hex; gasUsed: string };
export type Status = "pass" | "fail" | "blocked" | "dry" | "skipped";
export type StepResult = {
  id: string;
  title: string;
  status: Status;
  assertions: string[];
  txs: Tx[];
  notes: string[];
};

/** A step stopped by something outside the script (no open window, no quest named). */
export class Blocked extends Error {}
/** A dry run stops before its first write. */
export class DrySkip extends Error {}

/** The state every run keeps: the steps done and the browser keys (throwaway testnet keys). */
export type BaseState = {
  done: Record<string, StepResult>;
  keys: Record<string, string>;
};

export type Run<S extends BaseState> = ReturnType<typeof createRun<S>>;

/**
 * A run's steps, results and state file. Steps already passed in the state
 * file are not run again; `--only` runs the named steps alone.
 */
export function createRun<S extends BaseState>({
  dry,
  stateFile,
  only,
  initial,
}: {
  dry: boolean;
  stateFile?: string;
  only?: string[];
  initial: () => S;
}) {
  if (!dry && !stateFile)
    throw new Error(
      "--state=<file> is required for a live run: it keeps the throwaway browser keys, outside the repo",
    );
  const state: S =
    stateFile && existsSync(stateFile)
      ? (revive(readFileSync(stateFile, "utf8")) as S)
      : initial(); // our own file, written by `save`
  const save = () => {
    if (stateFile && !dry) writeFileSync(stateFile, json(state));
  };
  const results: StepResult[] = [];
  let current: StepResult = {
    id: "",
    title: "",
    status: "pass",
    assertions: [],
    txs: [],
    notes: [],
  };
  const log = (line: string) => console.log(line);

  function assert(name: string, ok: boolean, detail = ""): void {
    const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`;
    current.assertions.push(line);
    log(`    ${line}`);
    if (!ok)
      throw new Error(
        `Assertion failed: ${name}${detail ? ` (${detail})` : ""}`,
      );
  }
  const note = (line: string) => {
    current.notes.push(line);
    log(`    note: ${line}`);
  };
  /** Marks the step blocked by something outside the script and stops it. */
  const blocked = (why: string): never => {
    throw new Blocked(why);
  };

  async function step(
    id: string,
    title: string,
    body: () => Promise<void>,
  ): Promise<StepResult> {
    current = { id, title, status: "pass", assertions: [], txs: [], notes: [] };
    results.push(current);
    log(`\n== ${id}. ${title}${dry ? " (dry run)" : ""}`);
    const earlier = state.done[id];
    if (only && !only.includes(id)) {
      if (earlier) Object.assign(current, earlier);
      else current.status = "skipped";
      log("   not selected (--only)");
      return current;
    }
    if (!dry && earlier?.status === "pass") {
      Object.assign(current, earlier, {
        notes: [...earlier.notes, "done in an earlier run"],
      });
      log("   already done (state file)");
      return current;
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
    if (!dry) {
      state.done[id] = current;
      save();
    }
    return current;
  }

  const record = (what: string, hash: Hex, gasUsed: bigint) => {
    current.txs.push({ what, hash, gasUsed: gasUsed.toString() });
    log(`    tx ${what}: ${hash} (gas ${gasUsed})`);
  };

  /** A wallet transaction: sent, waited for; refused in a dry run. */
  async function sendFromWallet(
    w: Wallet,
    call: WalletCall,
    what: string,
  ): Promise<Hex> {
    if (dry) throw new DrySkip(`${what} (wallet transaction)`);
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

  /** The wallet as `handleOps` sender, its receipts recorded. */
  function walletOf(w: Wallet, what: string): Submitter {
    return {
      address: w.account.address,
      async send({ to, data, value, gas }) {
        if (dry) throw new DrySkip(`${what} (wallet-submitted user operation)`);
        const hash = await w.sendTransaction({ to, data, value, gas });
        const receipt = await client.waitForTransactionReceipt({ hash });
        record(what, hash, receipt.gasUsed);
        return { hash, receipt };
      },
    };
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
        if (dry) throw new DrySkip(`${what} (key-submitted user operation)`);
        const sent = await inner.send(call);
        record(what, sent.hash, sent.receipt.gasUsed);
        return sent;
      },
    };
  }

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

  function report(): void {
    log("\n== summary");
    for (const r of results)
      log(
        `${r.status.toUpperCase().padEnd(8)} ${r.id}. ${r.title}${r.txs.length ? ` (${r.txs.length} tx)` : ""}`,
      );
    if (stateFile && !dry)
      writeFileSync(`${stateFile}.report.json`, json(results));
  }

  return {
    dry,
    state,
    save,
    results,
    log,
    assert,
    note,
    blocked,
    step,
    record,
    sendFromWallet,
    walletOf,
    keyOf,
    keys,
    report,
  };
}

/** A user operation's outcome as the services return it: a refusal or failure throws with its decoded reason. */
export function expectOk(
  result: { ok: boolean; reason?: string; message?: string; hash?: Hex | null },
  what: string,
): Hex {
  if (!result.ok || !result.hash)
    throw new Error(
      `${what}: ${result.message ?? ""} [${result.reason ?? "no reason"}]`,
    );
  return result.hash;
}
