/**
 * Resolves a quest: snapshots its members' positions and writes the result as JSON.
 *
 *   cd packages/core && bun scripts/resolve-quest.ts <questTermId> [--chain 13579|1155]
 *     [--out <file>] [--rpc <url>] [--snapshot-now]
 *
 * Read only: no key, no transaction. The snapshot block is the last block at
 * or before the quest's end second (ADR 0076); positions are read at that block, so the
 * RPC must serve historical state (an archive node for a quest long past).
 * `--snapshot-now` reads the latest block of a quest that has not ended and
 * marks the file `provisional`. The quest's dates come from `VITE_QUEST_ADMINS`
 * (the app's admins), the manifest's admins when it is unset.
 * Output: `resolutions/<chainId>/<questTermId>.json` unless `--out` is given.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress, type Hex } from "viem";

import { FRAMEWORK } from "../src/delegation/framework";
import { questVoteEnforcerDeployment } from "../src/delegation/quest-vote-enforcer";
import { createDelegationClient } from "../src/delegation/rpc-client";
import { deriveVotingAccount } from "../src/delegation/voting-account";
import { multivaultV2Abi } from "../src/intuition/abi";
import { INTUITION_NETWORKS } from "../src/intuition/network";
import { META, QUEST_DURATION_DAYS } from "../src/quests/constants";
import {
  buildResolution,
  deriveManagers,
  matchDelegatedCasts,
  resolutionSchema,
  snapshotBlock,
} from "../src/quests/resolution";
import {
  readAdminBacking,
  readDelegationEvents,
  membersOfClaims,
  readEntries,
  readMembershipClaims,
  readQuest,
  readSharesAndPrices,
} from "../src/quests/resolution-reads";
import { resolveQuestSchedule } from "../src/quests/schedule";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
// the regex admits only 32-byte hex, so the cast is safe
const questId = args
  .find((a, i) => /^0x[0-9a-fA-F]{64}$/.test(a) && args[i - 1] !== "--out")
  ?.toLowerCase() as Hex | undefined;
const fail = (message: string): never => {
  console.error(`resolve-quest: ${message}`);
  process.exit(1);
};
if (!questId)
  fail(
    "usage: bun scripts/resolve-quest.ts <questTermId> [--chain 13579|1155] [--out file] [--rpc url] [--snapshot-now]",
  );

const chainId = Number(option("--chain") ?? 13579);
const network =
  Object.values(INTUITION_NETWORKS).find((n) => n.chain.id === chainId) ??
  fail(`unknown chain ${chainId}`);

const manifestPath = resolve(HERE, `../deployments/${chainId}.json`);
let manifest: unknown;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch {
  fail(
    `no deployment manifest for chain ${chainId} (${manifestPath}): the enforcer is not deployed there`,
  );
}
const deployment = questVoteEnforcerDeployment(
  chainId,
  { [chainId]: manifest },
  { multivault: network.multivault },
);
if (deployment.kind !== "deployed")
  fail(
    `chain ${chainId}: ${deployment.kind === "invalid" ? deployment.reason : "not deployed"}`,
  );
// `fail` above exits unless the deployment is `deployed`, so the narrowing is safe
const { config, deployBlock } = deployment as Extract<
  typeof deployment,
  { kind: "deployed" }
>;

// the app's admins (VITE_QUEST_ADMINS), else the ones the deployment recorded
const questAdmins = [
  ...new Set(
    // the manifest's `admins` is an address list written by the deploy script, read only for the ones that pass `isAddress`
    (
      (process.env.VITE_QUEST_ADMINS ?? "") ||
      ((manifest as { admins?: string[] }).admins ?? []).join(",")
    )
      .split(",")
      .map((a) => a.trim())
      .filter((a) => isAddress(a))
      .map((a) => getAddress(a)),
  ),
];
if (questAdmins.length === 0) fail("no quest admin: set VITE_QUEST_ADMINS");

const client = createDelegationClient(
  network.chain,
  option("--rpc") ? { url: option("--rpc") } : {},
);
const gql = async (query: string, variables: Record<string, unknown>) => {
  const res = await fetch(network.graphqlUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  // the indexer answers the standard GraphQL envelope; `data` stays unknown and is parsed by zod in the reads
  const body = (await res.json()) as {
    data?: unknown;
    errors?: Array<{ message: string }>;
  };
  if (!res.ok || body.errors)
    fail(
      `indexer: ${body.errors?.map((e) => e.message).join("; ") ?? res.statusText}`,
    );
  return body.data;
};
const readCurve = async (blockNumber?: bigint) =>
  (
    await client.readContract({
      address: config.multivault,
      abi: multivaultV2Abi,
      functionName: "getBondingCurveConfig",
      blockNumber,
    })
  ).defaultCurveId;

async function main() {
  const quest = await readQuest(gql, {
    questId: questId!,
    admins: questAdmins,
    curveId: await readCurve(),
  });
  const schedule = resolveQuestSchedule(quest.schedule, {
    admins: questAdmins,
    now: new Date(),
    durationDays: QUEST_DURATION_DAYS,
    startsOn: META.startsOn,
    endsOn: META.endsOn,
  });
  if (schedule.timeZone !== "UTC" || !schedule.end) {
    fail(
      "the quest has no admin-held timestamp schedule (ADR 0002): it predates timestamp atoms, so its end cannot be read",
    );
  }
  // the end is its last second, read as its last millisecond (ADR 0010): the snapshot is the last block of that second (ADR 0076)
  const endSecond = Math.floor(schedule.end!.getTime() / 1000);
  const questEnd = endSecond + 1;

  const latest = await client.getBlockNumber();
  const timestampOf = async (n: bigint) =>
    Number((await client.getBlock({ blockNumber: n })).timestamp);
  let block = await snapshotBlock(endSecond, {
    latest,
    timestampOf,
    from: deployBlock,
  });
  let provisional = false;
  if (block === null) {
    if (!flag("--snapshot-now")) {
      fail(
        `the quest ends ${new Date(questEnd * 1000).toISOString()}, after the latest block: wait, or pass --snapshot-now for a provisional file`,
      );
    }
    block = latest;
    provisional = true;
  }
  const snapshotTime = await timestampOf(block);
  const curveId = await readCurve(block);

  const entries = await readEntries(gql, {
    questId: questId!,
    before: new Date(snapshotTime * 1000).toISOString(),
  });
  const claims = await readMembershipClaims(gql);
  const backed = new Set(
    await readAdminBacking(client, {
      multivault: config.multivault,
      admins: questAdmins,
      claimIds: claims.map((c) => c.termId),
      curveId,
      block,
    }),
  );
  // the app's member rule, applied to what the admins back at the snapshot block
  const memberAddresses = membersOfClaims(
    claims.map((c) => ({
      subject: { data: c.account },
      positions: backed.has(c.termId) ? [{ account_id: c.account }] : [],
    })),
  );
  const members = await Promise.all(
    memberAddresses.map(async (address) => ({
      address,
      votingAccount: (await deriveVotingAccount(chainId, address)).address,
    })),
  );

  const termIds = entries.flatMap((e) => [e.tripleId, e.counterId]);
  const { shares, prices } = await readSharesAndPrices(client, {
    multivault: config.multivault,
    accounts: memberAddresses,
    termIds,
    curveId,
    block,
  });
  const events = await readDelegationEvents(client, {
    multivault: config.multivault,
    enforcer: config.enforcer,
    delegationManager: FRAMEWORK.delegationManager,
    questId: questId!,
    votingAccounts: members.map((m) => m.votingAccount),
    fromBlock: deployBlock,
    toBlock: block,
  });
  // a redeemer is a delegation account: the members' DAs name the wallet behind it
  const managers = await deriveManagers(chainId, memberAddresses);
  const casts = matchDelegatedCasts({
    delegationManager: FRAMEWORK.delegationManager,
    members,
    managers,
    questTermIds: termIds,
    ...events,
  });

  const resolution = buildResolution({
    chainId,
    multivault: config.multivault,
    curveId,
    quest: { id: questId!, label: quest.label },
    snapshot: { block, timestamp: snapshotTime, questEnd, provisional },
    members,
    entries,
    prices,
    shares,
    casts,
  });
  const out = resolve(
    option("--out") ?? `${HERE}/../resolutions/${chainId}/${questId}.json`,
  );
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    `${JSON.stringify(resolutionSchema.parse(resolution), null, 2)}\n`,
  );

  const delegated = resolution.members
    .flatMap((m) => m.positions)
    .filter((p) => p.delegated).length;
  console.log(`quest      ${resolution.quest.label} (${questId})`);
  console.log(
    `chain      ${chainId}, snapshot block ${block} at ${resolution.snapshot.time}${provisional ? " (PROVISIONAL: the quest has not ended)" : ""}`,
  );
  console.log(
    `members    ${members.length}, ${resolution.memberVoters} voted on ${entries.length} entries; ${delegated} positions with a delegated part (${casts.length} casts)`,
  );
  for (const t of resolution.top3)
    console.log(`top ${t.rank}     ${(t.split * 100).toFixed(2)}%  ${t.label}`);
  console.log(`written    ${out}`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
