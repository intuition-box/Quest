import {
  getAbiItem,
  getAddress,
  isAddress,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { z } from "zod";

import { questVoteEnforcerAbi } from "../delegation/quest-vote-enforcer";
import { multivaultV2Abi } from "../intuition/abi";
import { BEST_OF } from "./constants";
import { MEMBERSHIP_WHERE } from "./membership";
import type { GraphqlRequest, ScheduleTriple } from "./schedule";

/**
 * What the resolution script reads (spec/plan/resolution.md): the indexer for
 * the quest's entries, the membership claims and the schedule, the chain, at
 * the snapshot block, for every position and delegation event. Read only.
 * The indexer is asked only what the chain cannot list: which terms exist.
 */

/** The two client methods the chain reads need (the script gives the batched delegation client). */
export type ChainReader = Pick<PublicClient, "multicall" | "getLogs">;

const CALLS_PER_MULTICALL = 400;
const BLOCKS_PER_LOG_SCAN = 100_000n;

const need = <T>(v: T | undefined): T => {
  if (v === undefined)
    throw new Error("A delegation log came without one of its arguments");
  return v;
};

const chunks = <T>(xs: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / size) }, (_, i) =>
    xs.slice(i * size, (i + 1) * size),
  );

// ------------------------------------------------------------------ positions at a block

/**
 * `accounts`' shares on each of `termIds`, and each term's share price, all
 * read at `block` through Multicall3 (needs an archive node for old blocks).
 */
export async function readSharesAndPrices(
  client: Pick<ChainReader, "multicall">,
  {
    multivault,
    accounts,
    termIds,
    curveId,
    block,
    chunk = CALLS_PER_MULTICALL,
  }: {
    multivault: Address;
    accounts: readonly Address[];
    termIds: readonly Hex[];
    curveId: bigint;
    block: bigint;
    chunk?: number;
  },
): Promise<{
  shares: Array<{ account: Address; termId: Hex; shares: bigint }>;
  prices: Record<string, bigint>;
}> {
  const mv = { address: multivault, abi: multivaultV2Abi } as const;
  const heldKeys = accounts.flatMap((account) =>
    termIds.map((termId) => ({ account, termId })),
  );

  const read = async <T extends bigint>(
    contracts: Array<{
      functionName: "getShares" | "currentSharePrice";
      args: readonly unknown[];
    }>,
  ) => {
    const out: T[] = [];
    for (const part of chunks(contracts, chunk)) {
      const res = await client.multicall({
        // the two calls are typed by the vault's ABI; the union is narrowed by `functionName` above
        // each call is a getShares or currentSharePrice of the vault ABI: the union is not narrowed per element
        contracts: part.map((c) => ({ ...mv, ...c })) as never,
        blockNumber: block,
        allowFailure: false,
      });
      // both functions return uint256, a bigint
      out.push(...(res as unknown as T[]));
    }
    return out;
  };

  // concurrent, so a batched client sends the two reads as one round trip
  const [held, priced] = await Promise.all([
    read(
      heldKeys.map((k) => ({
        functionName: "getShares" as const,
        args: [k.account, k.termId, curveId],
      })),
    ),
    read(
      termIds.map((t) => ({
        functionName: "currentSharePrice" as const,
        args: [t, curveId],
      })),
    ),
  ]);
  return {
    shares: heldKeys.map((k, i) => ({ ...k, shares: held[i] })),
    prices: Object.fromEntries(termIds.map((t, i) => [t, priced[i]])),
  };
}

/** The claims in `claimIds` that an admin holds shares on at `block`: the membership the admins back. */
export async function readAdminBacking(
  client: Pick<ChainReader, "multicall">,
  {
    multivault,
    admins,
    claimIds,
    curveId,
    block,
  }: {
    multivault: Address;
    admins: readonly Address[];
    claimIds: readonly Hex[];
    curveId: bigint;
    block: bigint;
  },
): Promise<Hex[]> {
  const { shares } = await readSharesAndPrices(client, {
    multivault,
    accounts: admins,
    termIds: claimIds,
    curveId,
    block,
  });
  const backed = new Set(
    shares.filter((s) => s.shares > 0n).map((s) => s.termId),
  );
  return claimIds.filter((c) => backed.has(c));
}

// ------------------------------------------------------------------ delegation events

const depositedEvent = parseAbiItem(
  "event Deposited(address indexed sender, address indexed receiver, bytes32 indexed termId, uint256 curveId, uint256 assets, uint256 assetsAfterFees, uint256 shares, uint256 totalShares, uint8 vaultType)",
);
// The framework's event: the Smart Accounts Kit ships its ABI only as a typed constant, so it is written out.
const redeemedDelegationEvent = parseAbiItem(
  "event RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, (address delegate, address delegator, bytes32 authority, (address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature) delegation)",
);
const delegationUsedEvent = getAbiItem({
  abi: questVoteEnforcerAbi,
  name: "DelegationUsed",
});

export type DelegationEvents = {
  used: Array<{ txHash: Hex; delegationManager: Address; wallet: Address }>;
  redeemed: Array<{ txHash: Hex; rootDelegator: Address; redeemer: Address }>;
  deposits: Array<{
    txHash: Hex;
    blockNumber: bigint;
    sender: Address;
    receiver: Address;
    termId: Hex;
    shares: bigint;
    assets: bigint;
  }>;
};

/**
 * The delegation events the quest's votes can be attributed from (ADR 0008),
 * `fromBlock` (the enforcer's deployment) to `toBlock`, in chunks the RPC
 * accepts: the enforcer's `DelegationUsed` under the canonical manager for
 * this quest, the delegation account's `RedeemedDelegation` rooted in a member's voting
 * account, and the MultiVault's `Deposited` paid by one.
 */
export async function readDelegationEvents(
  client: Pick<ChainReader, "getLogs">,
  {
    multivault,
    enforcer,
    delegationManager,
    questId,
    votingAccounts,
    fromBlock,
    toBlock,
    chunk = BLOCKS_PER_LOG_SCAN,
  }: {
    multivault: Address;
    enforcer: Address;
    delegationManager: Address;
    questId: Hex;
    votingAccounts: readonly Address[];
    fromBlock: bigint;
    toBlock: bigint;
    chunk?: bigint;
  },
): Promise<DelegationEvents> {
  const events: DelegationEvents = { used: [], redeemed: [], deposits: [] };
  if (votingAccounts.length === 0) return events;
  const accounts = [...votingAccounts];
  for (let from = fromBlock; from <= toBlock; from += chunk) {
    const to = from + chunk - 1n < toBlock ? from + chunk - 1n : toBlock;
    const range = { fromBlock: from, toBlock: to };
    const [used, redeemed, deposits] = await Promise.all([
      client.getLogs({
        address: enforcer,
        event: delegationUsedEvent,
        args: { delegationManager, questId },
        ...range,
      }),
      client.getLogs({
        address: delegationManager,
        event: redeemedDelegationEvent,
        args: { rootDelegator: accounts },
        ...range,
      }),
      client.getLogs({
        address: multivault,
        event: depositedEvent,
        args: { sender: accounts },
        ...range,
      }),
    ]);
    // a log filtered by its indexed topics always decodes with every argument
    for (const l of used) {
      events.used.push({
        txHash: l.transactionHash,
        delegationManager: need(l.args.delegationManager),
        wallet: need(l.args.wallet),
      });
    }
    for (const l of redeemed) {
      events.redeemed.push({
        txHash: l.transactionHash,
        rootDelegator: need(l.args.rootDelegator),
        redeemer: need(l.args.redeemer),
      });
    }
    for (const l of deposits) {
      events.deposits.push({
        txHash: l.transactionHash,
        blockNumber: l.blockNumber,
        sender: need(l.args.sender),
        receiver: need(l.args.receiver),
        termId: need(l.args.termId),
        shares: need(l.args.shares),
        assets: need(l.args.assets),
      });
    }
  }
  return events;
}

// ------------------------------------------------------------------ the indexer

const termId = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

const QUEST_SCHEDULE = /* GraphQL */ `
  query QuestSchedule(
    $questId: String!
    $admins: [String!]!
    $curveId: numeric!
  ) {
    atom(term_id: $questId) {
      label
      as_subject_triples {
        creator_id
        predicate {
          label
        }
        object {
          label
          data
        }
        positions(
          where: { account_id: { _in: $admins }, curve_id: { _eq: $curveId } }
        ) {
          account_id
          shares
        }
      }
    }
  }
`;
const questScheduleData = z.object({
  atom: z
    .object({
      label: z.string().nullable(),
      as_subject_triples: z.array(
        z.object({
          creator_id: z.string(),
          predicate: z.object({ label: z.string().nullable() }).nullable(),
          object: z
            .object({
              label: z.string().nullable(),
              data: z.string().nullable(),
            })
            .nullable(),
          positions: z.array(
            z.object({ account_id: z.string(), shares: z.string() }),
          ),
        }),
      ),
    })
    .nullable(),
});

/** The quest's label and its outgoing triples with the admins' positions: the input of `resolveQuestSchedule`. */
export async function readQuest(
  request: GraphqlRequest,
  {
    questId,
    admins,
    curveId,
  }: { questId: Hex; admins: readonly Address[]; curveId: bigint },
): Promise<{ label: string | null; schedule: ScheduleTriple[] }> {
  const data = questScheduleData.parse(
    await request(QUEST_SCHEDULE, {
      questId,
      admins,
      curveId: String(curveId),
    }),
  );
  if (!data.atom) throw new Error(`No atom ${questId} on this chain's indexer`);
  return { label: data.atom.label, schedule: data.atom.as_subject_triples };
}

const QUEST_ENTRIES = /* GraphQL */ `
  query QuestEntries($questId: String!, $before: timestamptz!, $limit: Int!) {
    triples(
      where: {
        object_id: { _eq: $questId }
        predicate: { label: { _eq: "${BEST_OF}" } }
        created_at: { _lte: $before }
      }
      order_by: { created_at: asc }
      limit: $limit
    ) {
      term_id
      counter_term_id
      subject {
        term_id
        label
      }
    }
  }
`;
const questEntriesData = z.object({
  triples: z.array(
    z.object({
      term_id: termId,
      counter_term_id: termId,
      subject: z
        .object({ term_id: termId, label: z.string().nullable() })
        .nullable(),
    }),
  ),
});
const ENTRIES_LIMIT = 1000;

/** The quest's entries: "best of" triples created by `before` (an ISO time), with their counter-triples. */
export async function readEntries(
  request: GraphqlRequest,
  { questId, before }: { questId: Hex; before: string },
): Promise<
  Array<{ tripleId: Hex; counterId: Hex; entryId: Hex; label: string | null }>
> {
  const { triples } = questEntriesData.parse(
    await request(QUEST_ENTRIES, { questId, before, limit: ENTRIES_LIMIT }),
  );
  if (triples.length === ENTRIES_LIMIT)
    throw new Error(
      `The quest has ${ENTRIES_LIMIT} entries or more: paginate the read`,
    );
  return triples.flatMap((t) =>
    t.subject
      ? [
          {
            // the zod regex above admits only 32-byte hex: all three casts are safe
            tripleId: t.term_id as Hex,
            counterId: t.counter_term_id as Hex,
            entryId: t.subject.term_id as Hex,
            label: t.subject.label,
          },
        ]
      : [],
  );
}

const MEMBERSHIP_CLAIMS = /* GraphQL */ `
  query MembershipClaims($where: triples_bool_exp!, $limit: Int!) {
    triples(where: $where, limit: $limit) {
      term_id
      subject {
        data
      }
    }
  }
`;
const membershipClaimsData = z.object({
  triples: z.array(
    z.object({
      term_id: termId,
      subject: z.object({ data: z.string().nullable() }).nullable(),
    }),
  ),
});
const CLAIMS_LIMIT = 1000;

/** Every membership claim (account atoms only), whoever backs it: `readAdminBacking` tells which count. */
export async function readMembershipClaims(
  request: GraphqlRequest,
): Promise<Array<{ termId: Hex; account: Address }>> {
  const { triples } = membershipClaimsData.parse(
    await request(MEMBERSHIP_CLAIMS, {
      where: MEMBERSHIP_WHERE,
      limit: CLAIMS_LIMIT,
    }),
  );
  if (triples.length === CLAIMS_LIMIT)
    throw new Error(
      `${CLAIMS_LIMIT} membership claims or more: paginate the read`,
    );
  return triples.flatMap((t) =>
    t.subject?.data && isAddress(t.subject.data)
      ? // the zod regex above admits only 32-byte hex, so the cast is safe
        [{ termId: t.term_id as Hex, account: getAddress(t.subject.data) }]
      : [],
  );
}

/** A membership claim and the admins' positions on it, as the app's member query returns them. */
export type MembershipClaim = {
  subject: { data: string | null } | null;
  positions: Array<{ account_id: string }>;
};

/** The app's member rule (`useQuestMembers`): subjects of claims an admin backs, once each, checksummed. */
export function membersOfClaims(claims: readonly MembershipClaim[]): Address[] {
  return [
    ...new Set(
      claims
        .filter(
          (t) =>
            t.positions.length > 0 &&
            t.subject?.data &&
            isAddress(t.subject.data),
        )
        // the filter above keeps only claims whose subject data is an address
        .map((t) => getAddress(t.subject!.data!)),
    ),
  ];
}
