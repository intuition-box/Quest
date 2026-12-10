import { execSync } from "node:child_process";
/**
 * Seeds Intuition TESTNET with Intuition.box Quest data, signed by local OWS wallets.
 *
 *   cd packages/core && bun --env-file=../../apps/web/.env scripts/seed-testnet.ts [--dry-run]
 *
 * Needs INTUITION_PIN_API_KEY (pin API) and OWS wallets named
 * `${OWS_PREFIX}1` … `${OWS_PREFIX}10` (default prefix "trust-testing-account").
 * Wallet 1 acts as the team / quest admin: put its address in VITE_QUEST_ADMINS.
 * Re-runnable: existing atoms and triples are reused, not re-created.
 */
import { createRequire } from "node:module";
import {
  createPublicClient,
  getAddress,
  recoverMessageAddress,
  encodeFunctionData,
  formatEther,
  http,
  parseAbi,
  parseEther,
  serializeTransaction,
  stringToHex,
  type Hex,
} from "viem";
import { z } from "zod";

import { INTUITION_NETWORKS } from "../src/intuition/network";
import {
  findHeldScheduleTriples,
  planDateSchedule,
} from "../src/quests/schedule";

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
const PIN_API = "https://pin.intuition.systems/v1/graphql";
const PREFIX = process.env.OWS_PREFIX ?? "trust-testing-account";
const VOTE = parseEther("0.01");
const GRAPHQL = NETWORK.graphqlUrl;
/** Wallets 1–8 are intuition.box members; 9 and 10 vote without counting. */
const MEMBERS = [1, 2, 3, 4, 5, 6, 7, 8];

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

const wallets = Array.from({ length: 10 }, (_, i) => `${PREFIX}${i + 1}`);
// These wallets can share one mnemonic: OWS signs at HD index 0 unless told
// otherwise, so pass each wallet's own index (last segment of its EVM path).
const evm = Object.fromEntries(
  ows
    .listWallets()
    .filter((w) => wallets.includes(w.name))
    .map((w) => {
      const a = w.accounts.find((x) => x.chainId.startsWith("eip155:"))!;
      const path = a.derivationPath ?? (a as any).derivation_path ?? "";
      return [
        w.name,
        {
          address: a.address as Hex,
          index: Number(path.split("/").pop() ?? 0),
        },
      ];
    }),
);
for (const w of wallets)
  if (!evm[w]) throw new Error(`OWS wallet ${w} not found`);
const addressOf = Object.fromEntries(wallets.map((w) => [w, evm[w].address]));

// Refuse to run if a wallet would sign with another address.
for (const w of wallets) {
  const { signature } = ows.signMessage(
    w,
    CHAIN,
    "quest-seed",
    undefined,
    undefined,
    evm[w].index,
  );
  const signer = await recoverMessageAddress({
    message: "quest-seed",
    signature: (signature.startsWith("0x")
      ? signature
      : `0x${signature}`) as Hex,
  });
  if (signer.toLowerCase() !== evm[w].address.toLowerCase()) {
    throw new Error(`${w} signs as ${signer}, expected ${evm[w].address}`);
  }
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

// ------------------------------------------------------------------ atoms

type Thing = {
  name: string;
  description?: string;
  url?: string;
  image?: string;
};
const pinned = new Map<string, string>();

async function pin(t: Thing): Promise<string> {
  const key = JSON.stringify(t);
  if (pinned.has(key)) return pinned.get(key)!;
  const res = await fetch(PIN_API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: process.env.INTUITION_PIN_API_KEY ?? "",
    },
    body: JSON.stringify({
      query:
        `mutation($t: ThingInput!) { pinThing(thing: $t) { uri } }`.replace(
          "ThingInput",
          "PinThingInput",
        ),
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
  pinned.set(key, uri);
  return uri;
}

/** Atom ids for things, creating the missing ones in one tx from `wallet`. */
async function atoms(wallet: string, things: Thing[]): Promise<Hex[]> {
  const uris = await Promise.all(things.map(pin));
  const datas = uris.map((u) => stringToHex(u));
  const ids: Hex[] = await Promise.all(
    datas.map((d) => read("calculateAtomId", [d])),
  );
  const exists = await Promise.all(
    ids.map((id) => read("isTermCreated", [id])),
  );
  const missing = [
    ...new Map(
      ids.map((id, i) => [id, i] as const).filter(([, i]) => !exists[i]),
    ).values(),
  ];
  if (missing.length) {
    const cost: bigint = await read("getAtomCost");
    await send(
      wallet,
      encodeFunctionData({
        abi,
        functionName: "createAtoms",
        args: [missing.map((i) => datas[i]), missing.map(() => cost)],
      }),
      cost * BigInt(missing.length),
      `create ${missing.length} atom(s): ${missing.map((i) => things[i].name).join(", ")}`,
    );
  }
  return ids;
}

/** Canonical atom for a label on the graph (non-TextObject, most used), if any. */
async function existingAtom(label: string): Promise<Hex | null> {
  const res = await fetch(GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: `query($l: String!) { atoms(where: {label: {_eq: $l}, type: {_neq: "TextObject"}}, order_by: [{as_predicate_triples_aggregate: {count: desc}}, {as_object_triples_aggregate: {count: desc}}], limit: 1) { term_id } }`,
      variables: { l: label },
    }),
  });
  const body: any = await res.json();
  const id = (body?.data?.atoms?.[0]?.term_id as Hex) ?? null;
  // The indexer may know an atom the configured vault has never created.
  return id && (await read("isTermCreated", [id])) ? id : null;
}

/** Account atoms (data = checksummed address), created by `wallet` if missing. */
async function accountAtoms(wallet: string, addresses: Hex[]): Promise<Hex[]> {
  const datas = addresses.map((a) => stringToHex(getAddress(a)));
  const ids: Hex[] = await Promise.all(
    datas.map((d) => read("calculateAtomId", [d])),
  );
  const exists = await Promise.all(
    ids.map((id) => read("isTermCreated", [id])),
  );
  const missing = ids.map((_, i) => i).filter((i) => !exists[i]);
  if (missing.length) {
    const cost: bigint = await read("getAtomCost");
    await send(
      wallet,
      encodeFunctionData({
        abi,
        functionName: "createAtoms",
        args: [missing.map((i) => datas[i]), missing.map(() => cost)],
      }),
      cost * BigInt(missing.length),
      `create ${missing.length} account atom(s)`,
    );
  }
  return ids;
}

/** Plain-text atoms (timestamp atoms, ADR 0009), created by `wallet` if missing. */
async function textAtoms(wallet: string, texts: string[]): Promise<Hex[]> {
  const datas = texts.map((t) => stringToHex(t));
  const ids: Hex[] = await Promise.all(
    datas.map((d) => read("calculateAtomId", [d])),
  );
  const exists = await Promise.all(
    ids.map((id) => read("isTermCreated", [id])),
  );
  const missing = ids.map((_, i) => i).filter((i) => !exists[i]);
  if (missing.length) {
    const cost: bigint = await read("getAtomCost");
    await send(
      wallet,
      encodeFunctionData({
        abi,
        functionName: "createAtoms",
        args: [missing.map((i) => datas[i]), missing.map(() => cost)],
      }),
      cost * BigInt(missing.length),
      `create ${missing.length} timestamp atom(s): ${missing.map((i) => texts[i]).join(", ")}`,
    );
  }
  return ids;
}

const graphqlBody = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

/** The indexer, for the schedule triples a reschedule redeems. */
async function gql(
  query: string,
  variables: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const body = graphqlBody.parse(await res.json());
  if (body.errors?.length)
    throw new Error(`GraphQL: ${body.errors.map((e) => e.message).join("; ")}`);
  return body.data;
}

const spo = (s: Hex, p: Hex, o: Hex): [Hex, Hex, Hex] => [s, p, o];

async function triples(
  wallet: string,
  list: Array<[Hex, Hex, Hex]>,
  label: string,
): Promise<Hex[]> {
  const ids: Hex[] = await Promise.all(
    list.map((t) => read("calculateTripleId", t)),
  );
  const exists = await Promise.all(
    ids.map((id) => read("isTermCreated", [id])),
  );
  const missing = [
    ...new Map(
      ids.map((id, i) => [id, i] as const).filter(([, i]) => !exists[i]),
    ).values(),
  ];
  if (missing.length) {
    const cost: bigint = await read("getTripleCost");
    const pick = (k: 0 | 1 | 2) => missing.map((i) => list[i][k]);
    await send(
      wallet,
      encodeFunctionData({
        abi,
        functionName: "createTriples",
        args: [pick(0), pick(1), pick(2), missing.map(() => cost)],
      }),
      cost * BigInt(missing.length),
      `create ${missing.length} triple(s): ${label}`,
    );
  }
  return ids;
}

// ------------------------------------------------------------------ content

const BRIEFS = "https://github.com/intuition-box/Quest";
const quests: Array<Thing & { by: number }> = [
  {
    by: 1,
    name: "Give actionable feedback",
    description:
      "Test the Intuition.box website, the Missions journey or an ecosystem app with someone new to it. Document one obstacle with evidence, and recommend one specific improvement.",
    url: `${BRIEFS}#quest-1-give-actionable-feedback`,
  },
  {
    by: 1,
    name: "Implement a feedback",
    description:
      "Pick a feedback from the previous quest that you liked, implement it, and open a pull request. Link the PR.",
    url: `${BRIEFS}#quest-2-implement-a-feedback`,
  },
  {
    by: 7,
    name: "Missions explainer video",
    description:
      "Create a 60 to 90 second video explaining Intuition.box Missions and showing newcomers how to get started.",
    url: `${BRIEFS}/issues?q=missions+explainer+video`,
  },
  {
    by: 8,
    name: "Intuition.box article",
    description:
      "Write a practical guide about choosing a Mission, proposing one, or understanding Missions versus grants.",
    url: `${BRIEFS}/issues?q=article`,
  },
  {
    by: 9,
    name: "Ecosystem project discovery",
    description:
      "Research one project for the Intuition.box ecosystem directory: its purpose, verified links, current status and contribution opportunities.",
    url: `${BRIEFS}/issues?q=ecosystem+directory`,
  },
  {
    by: 10,
    name: "Builder starter kit",
    description:
      "Curate five resources for one type of Intuition.box contributor, and explain when and how to use each.",
    url: `${BRIEFS}/issues?q=starter+kit`,
  },
];

const entries: Array<Thing & { by: number }> = [
  {
    by: 2,
    name: "Missions page: no way to filter by skill",
    description:
      "A designer friend could not find a Mission for designers. Suggest a skill filter.",
    url: "https://github.com/intuition-box/intuition.box/issues?q=missions+filter",
  },
  {
    by: 3,
    name: "Wallet connect copy confuses newcomers",
    description:
      "Two testers did not know which network to pick. Suggest naming Intuition in the connect dialog.",
    url: "https://github.com/intuition-box/intuition.box/issues?q=wallet+network",
  },
  {
    by: 4,
    name: "Liquid voting: delegation is hard to undo",
    description:
      "Recorded a session where the tester could not find how to revoke a delegation.",
    url: "https://github.com/intuition-box/Liquid-Voting/issues?q=revoke+delegation",
  },
  {
    by: 5,
    name: "Explainer: add a glossary for atoms and triples",
    description:
      'New readers stopped at "triple". A short glossary on the explainer would help.',
    url: "https://github.com/intuition-box/governance-explainer/issues?q=glossary",
  },
  {
    by: 6,
    name: "Discord onboarding: pinned links are outdated",
    description:
      "Three pinned links in #start-here lead to old pages. List and replacements included.",
    url: "https://github.com/intuition-box/intuition.box/issues?q=discord+links",
  },
];

// FOR (+) / AGAINST (-) per wallet: entries by index, proposals by quest index (2–5)
const votes: Record<number, { entries: number[]; proposals: number[] }> = {
  1: { entries: [1, 2, 3], proposals: [2, 4] },
  2: { entries: [2, 4], proposals: [2, 3, -5] },
  3: { entries: [1, 3, 5], proposals: [4, 5] },
  4: { entries: [1, 2, -5], proposals: [2, 4] },
  5: { entries: [3, 4], proposals: [3, 4] },
  6: { entries: [1, 4], proposals: [2, -3] },
  7: { entries: [1, 2, 4], proposals: [2, 5] },
  8: { entries: [2, 3], proposals: [3, 4] },
  9: { entries: [1, -2, 3], proposals: [4, 5] },
  10: { entries: [1, 5], proposals: [2, 4, 5] },
};

// ------------------------------------------------------------------ run

const w = (n: number) => `${PREFIX}${n}`;
const day = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date();
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

console.log(
  `Seeding testnet${DRY ? " (dry run)" : ""}. Admin: ${addressOf[w(1)]}`,
);
if (!process.env.INTUITION_PIN_API_KEY)
  throw new Error("INTUITION_PIN_API_KEY is not set");

console.log("\n1. Team: quests 1 and 2, scheduled");
const [bestOf, collection] = await atoms(w(1), [
  { name: "best of" },
  { name: "Intuition.box Quest", url: "https://quest.dao.intuition.box" },
]);
const teamQuestIds = await atoms(
  w(1),
  quests.filter((q) => q.by === 1),
);
await triples(
  w(1),
  teamQuestIds.map((q) => [q, bestOf, collection]),
  "quest proposals 1–2",
);

// Quest 1 is inside its delegation window (start + 3 days .. end - 1 day,
// ADR 0005) on the day the seed runs; quest 2 follows it. Dates are UTC days
// written as timestamp atoms (ADRs 0002, 0009, 0010); a re-run on another day
// reschedules and redeems the earlier schedule (ADR 0011).
const todayUtc = new Date(
  Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
);
const schedule = [
  {
    quest: teamQuestIds[0],
    start: addDays(todayUtc, -3),
    end: addDays(todayUtc, 2),
  },
  {
    quest: teamQuestIds[1],
    start: addDays(todayUtc, 3),
    end: addDays(todayUtc, 9),
  },
];
const PLACES: Array<[string, number]> = [
  ["First Place", 125],
  ["Second Place", 75],
  ["Third Place", 50],
];
const admin = addressOf[w(1)];
const curveId: bigint = (await read("getBondingCurveConfig")).defaultCurveId;
const [startsOn, endsOn] = await atoms(w(1), [
  { name: "starts_on" },
  { name: "ends_on" },
]);
for (const [i, s] of schedule.entries()) {
  const previous = await findHeldScheduleTriples(gql, {
    questId: s.quest,
    predicateIds: [startsOn, endsOn],
    admin,
  });
  const plan = await planDateSchedule(client, {
    multivault: MV,
    questId: s.quest,
    admin,
    startsOnId: startsOn,
    endsOnId: endsOn,
    startDay: day(s.start),
    endDay: day(s.end),
    previous,
  });
  console.log(
    `  quest ${i + 1}: ${day(s.start)} 00:00:00 → ${day(s.end)} 23:59:59 UTC`,
  );
  await textAtoms(w(1), plan.atoms);
  const pairs: Array<[string, string]> = [
    ["total cash prize", "250 USDC"],
    ...PLACES.map(([p, a]) => [p, `${a} USDC`] as [string, string]),
  ];
  const ids = await atoms(
    w(1),
    pairs.flatMap(([p, o]) => [{ name: p }, { name: o }]),
  );
  await triples(
    w(1),
    [
      ...plan.create.map((t) => spo(t.subjectId, t.predicateId, t.objectId)),
      ...pairs.map((_, k) => spo(s.quest, ids[2 * k], ids[2 * k + 1])),
    ],
    `schedule + reward of quest ${i + 1}`,
  );
  if (plan.stakes.length) {
    // the triples may not exist yet in a dry run: no preview then
    const minShares = DRY
      ? plan.stakes.map(() => 0n)
      : await Promise.all(
          plan.stakes.map(
            async (t) =>
              ((await read("previewDeposit", [t, curveId, plan.stake]))[0] *
                99n) /
              100n,
          ),
        );
    await send(
      w(1),
      encodeFunctionData({
        abi,
        functionName: "depositBatch",
        args: [
          admin,
          plan.stakes,
          plan.stakes.map(() => curveId),
          plan.stakes.map(() => plan.stake),
          minShares,
        ],
      }),
      plan.stake * BigInt(plan.stakes.length),
      `admin holds the schedule of quest ${i + 1} (${plan.stakes.length} FOR deposit(s))`,
    );
  }
  if (plan.redeem.length) {
    const shares: bigint[] = await Promise.all(
      plan.redeem.map((t) => read("getShares", [admin, t, curveId])),
    );
    const minAssets = await Promise.all(
      plan.redeem.map(
        async (t, k) =>
          ((await read("previewRedeem", [t, curveId, shares[k]]))[0] * 99n) /
          100n,
      ),
    );
    await send(
      w(1),
      encodeFunctionData({
        abi,
        functionName: "redeemBatch",
        args: [
          admin,
          plan.redeem,
          plan.redeem.map(() => curveId),
          shares,
          minAssets,
        ],
      }),
      0n,
      `admin redeems the earlier schedule of quest ${i + 1}`,
    );
  }
}

console.log("\n2. Community proposals (wallets 7–10)");
const proposalTriples: Hex[] = [
  ...(await triples(
    w(1),
    teamQuestIds.map((q) => [q, bestOf, collection]),
    "already there",
  )),
];
for (const q of quests.filter((q) => q.by !== 1)) {
  const [id] = await atoms(w(q.by), [q]);
  const [t] = await triples(
    w(q.by),
    [[id, bestOf, collection]],
    `propose "${q.name}"`,
  );
  proposalTriples.push(t);
}

console.log("\n3. Entries to quest 1 (wallets 2–6)");
const entryTriples: Hex[] = [];
for (const e of entries) {
  const [id] = await atoms(w(e.by), [e]);
  const [t] = await triples(
    w(e.by),
    [[id, bestOf, teamQuestIds[0]]],
    `entry "${e.name}"`,
  );
  entryTriples.push(t);
}

console.log("\n4. Votes (all 10 wallets, 0.01 tTRUST each)");
const side = async (triple: Hex, n: number) =>
  n > 0 ? triple : ((await read("getCounterIdFromTripleId", [triple])) as Hex);
const sharesAbi = parseAbi([
  "function getShares(address,bytes32,uint256) view returns (uint256)",
]);
for (const [n, v] of Object.entries(votes)) {
  // re-runs: a wallet that already holds a stake on its first vote has voted
  const firstTriple = entryTriples[Math.abs(v.entries[0]) - 1];
  const firstTerm = await side(firstTriple, v.entries[0]);
  const held = await client.readContract({
    address: MV,
    abi: sharesAbi,
    functionName: "getShares",
    args: [addressOf[w(Number(n))], firstTerm, curveId],
  });
  if (held > 0n) {
    console.log(`  ${w(Number(n))} already voted, skipping`);
    continue;
  }
  const terms = [
    ...(await Promise.all(
      v.entries.map((k) => side(entryTriples[Math.abs(k) - 1], k)),
    )),
    ...(await Promise.all(
      v.proposals.map((k) => side(proposalTriples[Math.abs(k)], k)),
    )),
  ];
  const minShares = await Promise.all(
    terms.map(
      async (t) =>
        ((await read("previewDeposit", [t, curveId, VOTE]))[0] * 99n) / 100n,
    ),
  );
  await send(
    w(Number(n)),
    encodeFunctionData({
      abi,
      functionName: "depositBatch",
      args: [
        addressOf[w(Number(n))],
        terms,
        terms.map(() => curveId),
        terms.map(() => VOTE),
        minShares,
      ],
    }),
    VOTE * BigInt(terms.length),
    `${terms.length} votes`,
  );
}

console.log(
  "\n5. Membership: (account, is member of, intuition.box), backed by the admin",
);
const org =
  (await existingAtom("intuition.box")) ??
  (
    await atoms(w(1), [{ name: "intuition.box", url: "https://intuition.box" }])
  )[0];
const [memberOf] = (await existingAtom("is member of"))
  ? [(await existingAtom("is member of"))!]
  : await atoms(w(1), [{ name: "is member of" }]);
const accountIds = await accountAtoms(
  w(1),
  MEMBERS.map((n) => addressOf[w(n)]),
);
const membership = await triples(
  w(1),
  accountIds.map((a) => [a, memberOf, org]),
  `membership of wallets ${MEMBERS.join(", ")}`,
);
const adminShares = await Promise.all(
  membership.map((t) =>
    client.readContract({
      address: MV,
      abi: parseAbi([
        "function getShares(address,bytes32,uint256) view returns (uint256)",
      ]),
      functionName: "getShares",
      args: [addressOf[w(1)], t, curveId],
    }),
  ),
);
const unbacked = membership.filter((_, i) => adminShares[i] === 0n);
if (unbacked.length) {
  const minShares = await Promise.all(
    unbacked.map(
      async (t) =>
        ((await read("previewDeposit", [t, curveId, VOTE]))[0] * 99n) / 100n,
    ),
  );
  await send(
    w(1),
    encodeFunctionData({
      abi,
      functionName: "depositBatch",
      args: [
        addressOf[w(1)],
        unbacked,
        unbacked.map(() => curveId),
        unbacked.map(() => VOTE),
        minShares,
      ],
    }),
    VOTE * BigInt(unbacked.length),
    `admin backs ${unbacked.length} membership claim(s)`,
  );
}

console.log("\nDone. Quest 1:", teamQuestIds[0]);
