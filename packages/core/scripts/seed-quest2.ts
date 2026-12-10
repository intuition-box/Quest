/**
 * Seeds quest 2 ("Implement a feedback") on Intuition TESTNET: five entries and
 * the votes of seven of the ten test wallets, with two flips. It does not touch
 * the schedule, the rewards or quest 1 (`seed-testnet.ts` reschedules both
 * quests around the day it runs, which would reopen an ended quest 1).
 *
 *   cd packages/core && bun --env-file=../../apps/web/.env scripts/seed-quest2.ts [--dry-run]
 *
 * Needs INTUITION_PIN_API_KEY and the OWS wallets `${OWS_PREFIX}1` … `${OWS_PREFIX}10`
 * (default prefix "trust-testing-account"), as `seed-testnet.ts` does; its
 * signing, pinning and creation helpers are repeated here because that script
 * runs as it is imported. Re-runnable: what exists is reused, a wallet that
 * already voted is skipped, a flip already made is skipped.
 *
 * Wallets 6, 8 (members) and 10 are left without a vote, so the app's own vote
 * and a delegate's cast can still be tried on this quest.
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  createPublicClient,
  encodeFunctionData,
  formatEther,
  http,
  parseAbi,
  parseEther,
  recoverMessageAddress,
  serializeTransaction,
  stringToHex,
  type Hex,
} from "viem";

import { INTUITION_NETWORKS } from "../src/intuition/network";

const require = createRequire(import.meta.url);
const ows = require(
  `${execSync("npm root -g").toString().trim()}/@open-wallet-standard/core`,
) as {
  signAndSend: (
    w: string,
    chain: string,
    tx: string,
    p?: string,
    i?: number,
    rpc?: string,
  ) => { txHash: string };
  signMessage: (
    w: string,
    chain: string,
    msg: string,
    p?: string,
    enc?: string,
    i?: number,
  ) => { signature: string };
  listWallets: () => Array<{
    name: string;
    accounts: Array<{
      chainId: string;
      address: string;
      derivationPath?: string;
    }>;
  }>;
};

const DRY = process.argv.includes("--dry-run");
// Testnet only: chain, RPC, vault and indexer come from the app's network config.
const NETWORK = INTUITION_NETWORKS.testnet;
const RPC = NETWORK.chain.rpcUrls.default.http[0];
const CHAIN_ID = NETWORK.chain.id;
const CHAIN = `eip155:${CHAIN_ID}`;
const MV = NETWORK.multivault;
const GRAPHQL = NETWORK.graphqlUrl;
const PIN_API = "https://pin.intuition.systems/v1/graphql";
const PREFIX = process.env.OWS_PREFIX ?? "trust-testing-account";
const VOTE = parseEther("0.01");
const BRIEFS = "https://github.com/intuition-box/Quest";

const abi = parseAbi([
  "function getAtomCost() view returns (uint256)",
  "function getTripleCost() view returns (uint256)",
  "function calculateAtomId(bytes data) pure returns (bytes32)",
  "function calculateTripleId(bytes32 s, bytes32 p, bytes32 o) pure returns (bytes32)",
  "function getCounterIdFromTripleId(bytes32 tripleId) pure returns (bytes32)",
  "function isTermCreated(bytes32 id) view returns (bool)",
  "function getBondingCurveConfig() view returns ((address registry, uint256 defaultCurveId))",
  "function previewDeposit(bytes32 termId, uint256 curveId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFees)",
  "function createAtoms(bytes[] atomDatas, uint256[] assets) payable returns (bytes32[])",
  "function createTriples(bytes32[] s, bytes32[] p, bytes32[] o, uint256[] assets) payable returns (bytes32[])",
  "function depositBatch(address receiver, bytes32[] termIds, uint256[] curveIds, uint256[] assets, uint256[] minShares) payable returns (uint256[])",
  "function getShares(address account, bytes32 termId, uint256 curveId) view returns (uint256)",
  "function previewRedeem(bytes32 termId, uint256 curveId, uint256 shares) view returns (uint256 assetsAfterFees, uint256 sharesUsed)",
  "function redeemBatch(address receiver, bytes32[] termIds, uint256[] curveIds, uint256[] shares, uint256[] minAssets) returns (uint256[])",
]);
const client = createPublicClient({ transport: http(RPC) });
const read = (functionName: string, args: unknown[] = []) =>
  client.readContract({
    address: MV,
    abi,
    functionName: functionName as never,
    args: args as never,
  }) as Promise<any>;

// ------------------------------------------------------------------ wallets

const w = (n: number) => `${PREFIX}${n}`;
const wallets = Array.from({ length: 10 }, (_, i) => w(i + 1));
// The wallets can share one mnemonic: pass each wallet's own HD index.
const evm = Object.fromEntries(
  ows
    .listWallets()
    .filter((x) => wallets.includes(x.name))
    .map((x) => {
      const a = x.accounts.find((y) => y.chainId.startsWith("eip155:"))!;
      const path = a.derivationPath ?? (a as any).derivation_path ?? "";
      return [
        x.name,
        {
          address: a.address as Hex,
          index: Number(path.split("/").pop() ?? 0),
        },
      ];
    }),
);
for (const name of wallets)
  if (!evm[name]) throw new Error(`OWS wallet ${name} not found`);
const addressOf = Object.fromEntries(
  wallets.map((name) => [name, evm[name].address]),
);

// Refuse to run if a wallet would sign with another address.
for (const name of wallets) {
  const { signature } = ows.signMessage(
    name,
    CHAIN,
    "quest-seed",
    undefined,
    undefined,
    evm[name].index,
  );
  const signer = await recoverMessageAddress({
    message: "quest-seed",
    signature: (signature.startsWith("0x")
      ? signature
      : `0x${signature}`) as Hex,
  });
  if (signer.toLowerCase() !== evm[name].address.toLowerCase())
    throw new Error(
      `${name} signs as ${signer}, expected ${evm[name].address}`,
    );
}

async function send(wallet: string, data: Hex, value: bigint, what: string) {
  const from = addressOf[wallet];
  console.log(`  ${wallet} → ${what} (${formatEther(value)} tTRUST)`);
  if (DRY) return;
  const [nonce, gas, fees] = await Promise.all([
    client.getTransactionCount({ address: from, blockTag: "pending" }),
    client.estimateGas({ account: from, to: MV, data, value }),
    client.estimateFeesPerGas(),
  ]);
  const tx = serializeTransaction({
    chainId: CHAIN_ID,
    type: "eip1559",
    to: MV,
    data,
    value,
    nonce,
    gas: (gas * 12n) / 10n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  });
  const { txHash } = ows.signAndSend(
    wallet,
    CHAIN,
    tx,
    undefined,
    evm[wallet].index,
    RPC,
  );
  const receipt = await client.waitForTransactionReceipt({
    hash: txHash as Hex,
  });
  if (receipt.status !== "success")
    throw new Error(`${what} reverted: ${txHash}`);
  console.log(`    ✓ ${txHash}`);
}

// ------------------------------------------------------------------ atoms and triples

type Thing = {
  name: string;
  description?: string;
  url?: string;
  image?: string;
};

async function pin(t: Thing): Promise<string> {
  const res = await fetch(PIN_API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: process.env.INTUITION_PIN_API_KEY ?? "",
    },
    body: JSON.stringify({
      query: `mutation($t: PinThingInput!) { pinThing(thing: $t) { uri } }`,
      variables: {
        t: {
          name: t.name,
          description: t.description ?? "",
          image: t.image ?? "",
          url: t.url ?? "",
        },
      },
    }),
  });
  const body: any = await res.json();
  const uri = body?.data?.pinThing?.uri;
  if (!uri)
    throw new Error(
      `pin failed for "${t.name}": ${JSON.stringify(body).slice(0, 300)}`,
    );
  return uri;
}

/** The atom id of a pinned Thing (the id comes from the pinned URI alone). */
const atomIdOf = async (t: Thing): Promise<{ id: Hex; data: Hex }> => {
  const data = stringToHex(await pin(t));
  return { id: await read("calculateAtomId", [data]), data };
};

/** The atom of a Thing, created by `wallet` if it does not exist yet. */
async function atom(wallet: string, t: Thing): Promise<Hex> {
  const { id, data } = await atomIdOf(t);
  if (!(await read("isTermCreated", [id]))) {
    const cost: bigint = await read("getAtomCost");
    await send(
      wallet,
      encodeFunctionData({
        abi,
        functionName: "createAtoms",
        args: [[data], [cost]],
      }),
      cost,
      `create the atom "${t.name}"`,
    );
  }
  return id;
}

/** A triple, created by `wallet` if it does not exist yet. */
async function triple(
  wallet: string,
  spo: [Hex, Hex, Hex],
  label: string,
): Promise<Hex> {
  const id: Hex = await read("calculateTripleId", spo);
  if (!(await read("isTermCreated", [id]))) {
    const cost: bigint = await read("getTripleCost");
    await send(
      wallet,
      encodeFunctionData({
        abi,
        functionName: "createTriples",
        args: [[spo[0]], [spo[1]], [spo[2]], [cost]],
      }),
      cost,
      label,
    );
  }
  return id;
}

// ------------------------------------------------------------------ content

/** Quest 2, exactly as `seed-testnet.ts` pins it: the same Thing gives the same atom id. */
const QUEST_2: Thing = {
  name: "Implement a feedback",
  description:
    "Pick a feedback from the previous quest that you liked, implement it, and open a pull request. Link the PR.",
  url: `${BRIEFS}#quest-2-implement-a-feedback`,
};

/** Each entry implements one feedback of quest 1; the links are searches, not real pull requests. */
const entries: Array<Thing & { by: number }> = [
  {
    by: 3,
    name: "PR: skill filter on the Missions page",
    description:
      'Adds a skill filter with design, dev, content and community tags. Implements "Missions page: no way to filter by skill".',
    url: "https://github.com/intuition-box/intuition.box/pulls?q=missions+skill+filter",
  },
  {
    by: 5,
    name: "PR: name the Intuition network in the connect dialog",
    description:
      'The connect dialog now names Intuition and switches network in one click. Implements "Wallet connect copy confuses newcomers".',
    url: "https://github.com/intuition-box/intuition.box/pulls?q=connect+dialog+network",
  },
  {
    by: 2,
    name: "PR: one-click revoke on the delegation list",
    description:
      'Each delegation row gets a Revoke button with a confirmation. Implements "Liquid voting: delegation is hard to undo".',
    url: "https://github.com/intuition-box/Liquid-Voting/pulls?q=revoke+delegation",
  },
  {
    by: 9,
    name: "PR: glossary for atoms and triples in the explainer",
    description:
      'A glossary page and hover definitions on the first use of each term. Implements "Explainer: add a glossary for atoms and triples".',
    url: "https://github.com/intuition-box/governance-explainer/pulls?q=glossary",
  },
  {
    by: 4,
    name: "PR: refresh the pinned links in #start-here",
    description:
      'Replaces the three outdated pinned links and adds a monthly link check. Implements "Discord onboarding: pinned links are outdated".',
    url: "https://github.com/intuition-box/intuition.box/pulls?q=discord+pinned+links",
  },
  {
    by: 7,
    name: "PR: empty state on the Missions page",
    description:
      "Shows what to do when no Mission matches the filters. Builds on the skill filter feedback.",
    url: "https://github.com/intuition-box/intuition.box/pulls?q=missions+empty+state",
  },
];

/** FOR (+) / AGAINST (−) per wallet, entries by number. Wallets 6, 8 and 10 do not vote. */
const votes: Record<number, number[]> = {
  1: [1, 3],
  2: [1, 3, -5],
  3: [1, 2, 4],
  4: [2, 5],
  5: [2, 3, 4],
  7: [1, 6, -4],
  9: [3, 4],
};

/** After the votes: the wallet moves its whole FOR stake on the entry to AGAINST. */
const flips: Array<{ wallet: number; entry: number }> = [
  { wallet: 3, entry: 4 },
  { wallet: 5, entry: 2 },
];

// ------------------------------------------------------------------ run

console.log(`Seeding quest 2 on testnet${DRY ? " (dry run)" : ""}.`);
if (!process.env.INTUITION_PIN_API_KEY)
  throw new Error("INTUITION_PIN_API_KEY is not set");

const curveId: bigint = (await read("getBondingCurveConfig")).defaultCurveId;
const { id: bestOf } = await atomIdOf({ name: "best of" });
const { id: quest } = await atomIdOf(QUEST_2);
const { id: collection } = await atomIdOf({
  name: "Intuition.box Quest",
  url: "https://quest.dao.intuition.box",
});
// the quest must already be on the Intuition.box Quest list: this script creates neither it nor its schedule
const listed: Hex = await read("calculateTripleId", [
  quest,
  bestOf,
  collection,
]);
if (
  !(await read("isTermCreated", [quest])) ||
  !(await read("isTermCreated", [listed]))
) {
  throw new Error(
    `Quest 2 (${quest}) is not on the Intuition.box Quest list: run seed-testnet.ts first`,
  );
}
console.log(`Quest 2: ${quest}`);

// its admin-held schedule, to say where the quest stands
const sched: any = await (
  await fetch(GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: `query($q: String!) { triples(where: {subject_id: {_eq: $q}, predicate: {label: {_in: ["starts_on", "ends_on"]}}, positions: {shares: {_gt: "0"}}}) { predicate { label } object { data } } }`,
      variables: { q: quest },
    }),
  })
).json();
for (const t of sched?.data?.triples ?? []) {
  const seconds = Number(t.object?.data);
  if (Number.isFinite(seconds))
    console.log(
      `  ${t.predicate.label}: ${new Date(seconds * 1000).toISOString()}`,
    );
}

console.log("\nBalances");
for (const name of wallets)
  console.log(
    `  ${name} ${addressOf[name]}: ${formatEther(await client.getBalance({ address: addressOf[name] }))} tTRUST`,
  );

console.log("\n1. Entries");
const entryTriples: Hex[] = [];
for (const e of entries) {
  const { by, ...thing } = e;
  const id = await atom(w(by), thing);
  entryTriples.push(
    await triple(w(by), [id, bestOf, quest], `entry "${e.name}"`),
  );
}

const side = async (t: Hex, n: number) =>
  n > 0 ? t : ((await read("getCounterIdFromTripleId", [t])) as Hex);
const shares = (wallet: string, term: Hex): Promise<bigint> =>
  read("getShares", [addressOf[wallet], term, curveId]);
// a dry run before the entries exist cannot preview a deposit on them
const minSharesFor = (terms: Hex[]) =>
  Promise.all(
    terms.map(async (t) =>
      (await read("isTermCreated", [t]))
        ? ((await read("previewDeposit", [t, curveId, VOTE]))[0] * 99n) / 100n
        : 0n,
    ),
  );

console.log(`\n2. Votes (${formatEther(VOTE)} tTRUST per entry)`);
for (const [n, picks] of Object.entries(votes)) {
  const wallet = w(Number(n));
  const terms = await Promise.all(
    picks.map((k) => side(entryTriples[Math.abs(k) - 1], k)),
  );
  // re-runs: a wallet holding a stake on either side of one of its picks has voted (a flip moves it to the other side)
  const held = await Promise.all(
    picks
      .flatMap((k) => [
        side(entryTriples[Math.abs(k) - 1], 1),
        side(entryTriples[Math.abs(k) - 1], -1),
      ])
      .map(async (t) => shares(wallet, await t)),
  );
  if (held.some((s) => s > 0n)) {
    console.log(`  ${wallet} already voted, skipping`);
    continue;
  }
  await send(
    wallet,
    encodeFunctionData({
      abi,
      functionName: "depositBatch",
      args: [
        addressOf[wallet],
        terms,
        terms.map(() => curveId),
        terms.map(() => VOTE),
        await minSharesFor(terms),
      ],
    }),
    VOTE * BigInt(terms.length),
    `${terms.length} votes: ${picks.map((k) => `${k > 0 ? "FOR" : "AGAINST"} ${Math.abs(k)}`).join(", ")}`,
  );
}

console.log("\n3. Flips (FOR → AGAINST)");
for (const f of flips) {
  const wallet = w(f.wallet);
  const pro = entryTriples[f.entry - 1];
  const con = await side(pro, -1);
  const [heldFor, heldAgainst] = await Promise.all([
    shares(wallet, pro),
    shares(wallet, con),
  ]);
  if (heldAgainst > 0n) {
    console.log(`  ${wallet} already flipped entry ${f.entry}, skipping`);
    continue;
  }
  if (heldFor === 0n && !DRY) {
    console.log(`  ${wallet} holds nothing FOR entry ${f.entry}, skipping`);
    continue;
  }
  const minAssets =
    heldFor > 0n
      ? ((await read("previewRedeem", [pro, curveId, heldFor]))[0] * 99n) / 100n
      : 0n;
  await send(
    wallet,
    encodeFunctionData({
      abi,
      functionName: "redeemBatch",
      args: [addressOf[wallet], [pro], [curveId], [heldFor], [minAssets]],
    }),
    0n,
    `withdraw FOR entry ${f.entry}`,
  );
  await send(
    wallet,
    encodeFunctionData({
      abi,
      functionName: "depositBatch",
      args: [
        addressOf[wallet],
        [con],
        [curveId],
        [VOTE],
        await minSharesFor([con]),
      ],
    }),
    VOTE,
    `stake AGAINST entry ${f.entry}`,
  );
}

console.log(`\nDone. Quest 2: ${quest}`);
