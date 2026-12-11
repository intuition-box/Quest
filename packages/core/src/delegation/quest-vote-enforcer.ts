import type { Caveat } from "@metamask/smart-accounts-kit";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  isAddress,
  isAddressEqual,
  isHex,
  parseAbi,
  size,
  stringToHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import { parseTimestampAtomText } from "../quests/schedule";
import { FRAMEWORK } from "./framework";

/**
 * `QuestVoteEnforcer` (spec/plan/quest-delegation.md, ADRs 0005, 0008), the
 * caveat on every Quest delegation: its per-chain deployment, read from a
 * manifest (ADR 0014), its ABI, and the byte layout of its terms and args.
 */

/** `QuestVoteEnforcer.MAX_TERMS_PER_CALL`: term ids one execution may name. */
export const MAX_TERMS_PER_CALL = 32;

/** `DELEGATE_OPENS`: delegates vote from a quest's start + 3 days, on every chain (ADR 0008). */
export const DELEGATE_OPENS = 3n * 86_400n;
/** `DELEGATE_CLOSES`: delegates stop at a quest's end − 1 day, on every chain (ADR 0008). */
export const DELEGATE_CLOSES = 86_400n;

/** What the app needs of a chain's `QuestVoteEnforcer` deployment: the contract and the atoms it pins. */
export type QuestVoteEnforcerConfig = {
  chainId: number;
  /** The MultiVault the enforcer was deployed against: every vote targets it. */
  multivault: Address;
  enforcer: Address;
  /** `Intuition.box Quest`: every voted quest is `(quest, best of, collection)`. */
  collectionId: Hex;
  bestOfId: Hex;
  startsOnId: Hex;
  endsOnId: Hex;
};

/** Term ids of `has voting account` and `has delegation manager` (spec/plan/delegation-account.md, Ontology). */
export type AccountPredicates = {
  hasVotingAccountId: Hex | null;
  hasDelegationManagerId: Hex | null;
};

export type EnforcerDeployment =
  /** `deployBlock`: where the delegation log scans start; nothing of ours predates the enforcer. */
  | {
      kind: "deployed";
      config: QuestVoteEnforcerConfig;
      deployBlock: bigint;
      /** The Quest publisher's wallet (ADR 0027): it shares signed delegations on the graph; null where there is none. */
      publisher: Address | null;
      /** The account predicates the publisher writes at setup; null until the manifest names them. */
      predicates: AccountPredicates;
    }
  | { kind: "not-deployed"; chainId: number }
  | { kind: "invalid"; chainId: number; reason: string };

const nonZeroAddress = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), "not an address")
  .refine((v) => v.toLowerCase() !== zeroAddress, "zero address")
  // refined to an address just above
  .transform((v) => getAddress(v as Address));

const termId = z
  .string()
  .refine((v) => isHex(v) && size(v) === 32, "not a 32-byte term id")
  .refine((v) => v.toLowerCase() !== zeroHash, "zero term id")
  // refined to 32-byte hex just above; lowercased as the indexer stores term ids
  .transform((v) => v.toLowerCase() as Hex);

/**
 * The fields the app reads from `packages/core/deployments/<chainId>.json`
 * (ADR 0014); the deployment may record more (owner, admins).
 */
const enforcerManifestSchema = z.object({
  chainId: z.number().int().positive(),
  multivault: nonZeroAddress,
  questVoteEnforcer: nonZeroAddress,
  collectionId: termId,
  bestOfId: termId,
  startsOnId: termId,
  endsOnId: termId,
  deployBlock: z.number().int().nonnegative(),
  publisher: nonZeroAddress.optional(),
  /** The `has voting account` and `has delegation manager` predicates (spec/plan/delegation-account.md, Ontology), once created. */
  hasVotingAccountId: termId.optional(),
  hasDelegationManagerId: termId.optional(),
});

/**
 * The `QuestVoteEnforcer` deployment of `chainId`, from the manifests shipped
 * with the app, keyed by chain id. No manifest means not deployed, a value the
 * app shows rather than an address it invents (ADR 0014).
 */
export function questVoteEnforcerDeployment(
  chainId: number,
  manifests: Readonly<Record<number, unknown>>,
  { multivault }: { multivault: Address },
): EnforcerDeployment {
  if (!(chainId in manifests)) return { kind: "not-deployed", chainId };
  const parsed = enforcerManifestSchema.safeParse(manifests[chainId]);
  if (!parsed.success) {
    const reason = parsed.error.issues
      .map((i) => `${i.path.join(".") || "manifest"}: ${i.message}`)
      .join("; ");
    return { kind: "invalid", chainId, reason };
  }
  const m = parsed.data;
  if (m.chainId !== chainId)
    return {
      kind: "invalid",
      chainId,
      reason: `manifest names chain ${m.chainId}`,
    };
  if (!isAddressEqual(m.multivault, multivault)) {
    return {
      kind: "invalid",
      chainId,
      reason: `QuestVoteEnforcer was deployed against vault ${m.multivault}`,
    };
  }
  return {
    kind: "deployed",
    config: {
      chainId,
      multivault: m.multivault,
      enforcer: m.questVoteEnforcer,
      collectionId: m.collectionId,
      bestOfId: m.bestOfId,
      startsOnId: m.startsOnId,
      endsOnId: m.endsOnId,
    },
    deployBlock: BigInt(m.deployBlock),
    publisher: m.publisher ?? null,
    predicates: {
      hasVotingAccountId: m.hasVotingAccountId ?? null,
      hasDelegationManagerId: m.hasDelegationManagerId ?? null,
    },
  };
}

/** The signed terms: the owner's wallet, the domain atom, the cap per quest in wei (ADR 0005). */
export type QuestVoteTerms = {
  wallet: Address;
  domainId: Hex;
  capPerQuest: bigint;
};

/** A manager link's terms: the owner's delegation account added (ADR 0033). */
export type ManagerLinkTerms = QuestVoteTerms & { manager: Address };

/**
 * Terms naming the delegate's manager link (ADR 0039): `manager` is zero on a
 * delegation or a relay, `delegateLink` zero checks nothing.
 */
export type LinkedTerms = QuestVoteTerms & {
  manager: Address;
  delegateLink: Hex;
};

/** The terms of any Quest link, by the layout `QuestVoteEnforcer.getTermsInfo` reads. */
export type EnforcerTerms =
  | ({ kind: "delegation" } & QuestVoteTerms)
  | ({ kind: "manager-link" } & ManagerLinkTerms)
  | ({ kind: "linked" } & LinkedTerms);

const TERMS_ABI = [
  { type: "address" },
  { type: "bytes32" },
  { type: "uint256" },
] as const;
const MANAGER_TERMS_ABI = [...TERMS_ABI, { type: "address" }] as const;
const LINKED_TERMS_ABI = [...MANAGER_TERMS_ABI, { type: "bytes32" }] as const;

/** `QuestVoteEnforcer.TERMS_LENGTH`: a delegation's or a relay's terms. */
export const TERMS_LENGTH = 96;
/** `QuestVoteEnforcer.MANAGER_TERMS_LENGTH`: a manager link's terms (ADR 0033). */
export const MANAGER_TERMS_LENGTH = 128;
/** `QuestVoteEnforcer.LINKED_TERMS_LENGTH`: terms naming the delegate's manager link (ADR 0039). Any other length reverts `InvalidTermsLength`. */
export const LINKED_TERMS_LENGTH = 160;

export function encodeQuestVoteTerms({
  wallet,
  domainId,
  capPerQuest,
}: QuestVoteTerms): Hex {
  return encodeAbiParameters(TERMS_ABI, [wallet, domainId, capPerQuest]);
}

/** A manager link's 128-byte terms; a zero manager would revert `ZeroAddress`, so it is a programming error here. */
export function encodeManagerLinkTerms({
  wallet,
  domainId,
  capPerQuest,
  manager,
}: ManagerLinkTerms): Hex {
  if (isAddressEqual(manager, zeroAddress))
    throw new Error("A manager link names the owner’s delegation account");
  return encodeAbiParameters(MANAGER_TERMS_ABI, [
    wallet,
    domainId,
    capPerQuest,
    manager,
  ]);
}

/** The 160-byte terms naming the delegate's manager link (ADR 0039). */
export function encodeLinkedTerms({
  wallet,
  domainId,
  capPerQuest,
  manager,
  delegateLink,
}: LinkedTerms): Hex {
  return encodeAbiParameters(LINKED_TERMS_ABI, [
    wallet,
    domainId,
    capPerQuest,
    manager,
    delegateLink,
  ]);
}

/** A delegation's 96-byte terms, or null for any other layout or length. */
export function decodeQuestVoteTerms(terms: Hex): QuestVoteTerms | null {
  if (!isHex(terms) || size(terms) !== TERMS_LENGTH) return null;
  const [wallet, domainId, capPerQuest] = decodeAbiParameters(TERMS_ABI, terms);
  return { wallet, domainId, capPerQuest };
}

/**
 * The terms of any Quest link, as `QuestVoteEnforcer.getTermsInfo` reads them,
 * or null where it reverts: a length other than 96, 128 or 160 bytes, or a
 * 128-byte manager link naming a zero manager.
 */
export function decodeEnforcerTerms(terms: Hex): EnforcerTerms | null {
  if (!isHex(terms)) return null;
  switch (size(terms)) {
    case TERMS_LENGTH: {
      const [wallet, domainId, capPerQuest] = decodeAbiParameters(
        TERMS_ABI,
        terms,
      );
      return { kind: "delegation", wallet, domainId, capPerQuest };
    }
    case MANAGER_TERMS_LENGTH: {
      const [wallet, domainId, capPerQuest, manager] = decodeAbiParameters(
        MANAGER_TERMS_ABI,
        terms,
      );
      if (isAddressEqual(manager, zeroAddress)) return null;
      return { kind: "manager-link", wallet, domainId, capPerQuest, manager };
    }
    case LINKED_TERMS_LENGTH: {
      const [wallet, domainId, capPerQuest, manager, delegateLink] =
        decodeAbiParameters(LINKED_TERMS_ABI, terms);
      return {
        kind: "linked",
        wallet,
        domainId,
        capPerQuest,
        manager,
        delegateLink,
      };
    }
    default:
      return null;
  }
}

/** The `QuestVoteEnforcer` caveat with these terms; args are set at redemption. */
export function questVoteCaveat(
  config: QuestVoteEnforcerConfig,
  terms: QuestVoteTerms,
): Caveat {
  if (isAddressEqual(terms.wallet, zeroAddress))
    throw new Error("A Quest delegation names its owner’s wallet");
  if (terms.domainId.toLowerCase() === zeroHash)
    throw new Error("A Quest delegation names a domain atom");
  return {
    enforcer: config.enforcer,
    terms: encodeQuestVoteTerms(terms),
    args: "0x",
  };
}

/** A redeemer's witness for one schedule triple: the timestamp atom's text and the admin holding it (ADR 0008). */
export type ScheduleWitness = { timestamp: string; admin: Address };

/** `abi.encode(Args)` of `QuestVoteEnforcer.sol`. */
export const ARGS_ABI = [
  {
    type: "tuple",
    components: [
      { name: "questId", type: "bytes32" },
      { name: "entryIds", type: "bytes32[]" },
      {
        name: "startsOn",
        type: "tuple",
        components: [
          { name: "timestamp", type: "bytes" },
          { name: "admin", type: "address" },
        ],
      },
      {
        name: "endsOn",
        type: "tuple",
        components: [
          { name: "timestamp", type: "bytes" },
          { name: "admin", type: "address" },
        ],
      },
    ],
  },
] as const;

/** The owner's path ignores the schedule witnesses (ADR 0008). */
const NO_WITNESS = { timestamp: "0x" as Hex, admin: zeroAddress };

function encodeWitness(witness: ScheduleWitness | undefined) {
  if (!witness) return NO_WITNESS;
  if (parseTimestampAtomText(witness.timestamp) === null) {
    throw new Error(
      `Not a timestamp the enforcer parses: "${witness.timestamp}"`,
    );
  }
  return { timestamp: stringToHex(witness.timestamp), admin: witness.admin };
}

/**
 * The redeemer's args for one execution: the quest, the entry behind each of
 * its term ids in order, and the schedule witnesses a delegated deposit needs.
 * One execution names 1 to `MAX_TERMS_PER_CALL` term ids; anything else would
 * revert, so it is a programming error here.
 */
export function encodeQuestVoteArgs({
  questId,
  entryIds,
  startsOn,
  endsOn,
}: {
  questId: Hex;
  entryIds: readonly Hex[];
  startsOn?: ScheduleWitness;
  endsOn?: ScheduleWitness;
}): Hex {
  if (entryIds.length === 0 || entryIds.length > MAX_TERMS_PER_CALL) {
    throw new Error(
      `One execution names 1 to ${MAX_TERMS_PER_CALL} term ids, not ${entryIds.length}`,
    );
  }
  return encodeAbiParameters(ARGS_ABI, [
    {
      questId,
      entryIds: [...entryIds],
      startsOn: encodeWitness(startsOn),
      endsOn: encodeWitness(endsOn),
    },
  ]);
}

/** The `QuestVoteEnforcer` surface the app reads, from `contracts/src/QuestVoteEnforcer.sol`. */
export const questVoteEnforcerAbi = parseAbi([
  "function MULTI_VAULT() view returns (address)",
  "function COLLECTION_ID() view returns (bytes32)",
  "function BEST_OF_ID() view returns (bytes32)",
  "function STARTS_ON_ID() view returns (bytes32)",
  "function ENDS_ON_ID() view returns (bytes32)",
  "function DELEGATE_OPENS() view returns (uint64)",
  "function DELEGATE_CLOSES() view returns (uint64)",
  "function isAdmin(address account) view returns (bool)",
  "function isUsed(address delegationManager, bytes32 delegationHash, bytes32 questId) view returns (bool)",
  "function TERMS_LENGTH() view returns (uint256)",
  "function MANAGER_TERMS_LENGTH() view returns (uint256)",
  "function LINKED_TERMS_LENGTH() view returns (uint256)",
  "function votingAccountOf(address wallet) pure returns (address)",
  "function votingAccountInitCode(address wallet) pure returns (bytes)",
  "event DelegationUsed(address indexed delegationManager, bytes32 indexed delegationHash, bytes32 indexed questId, address wallet, address redeemer)",
]);

/** Every error `QuestVoteEnforcer` (and its `Ownable2Step`) reverts with, for readable preflight reasons. */
export const questVoteEnforcerErrorsAbi = parseAbi([
  "error OwnableUnauthorizedAccount(address account)",
  "error OwnableInvalidOwner(address owner)",
  "error ZeroAddress()",
  "error ZeroTermId()",
  "error TooManyAdmins(uint256 count, uint256 max)",
  "error AdminUnchanged(address admin, bool listed)",
  "error RenounceDisabled()",
  "error InvalidExecutionMode(bytes32 mode)",
  "error InvalidTermsLength(uint256 length)",
  "error InvalidTarget(address target)",
  "error InvalidMethod(bytes4 selector)",
  "error InvalidReceiver(address receiver, address wallet)",
  "error TermCountOutOfRange(uint256 count)",
  "error ArgsLengthMismatch(uint256 entries, uint256 termIds)",
  "error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId)",
  "error QuestNotInCollection(bytes32 questId)",
  "error QuestNotInDomain(bytes32 questId, bytes32 domainId)",
  "error DelegateCannotRedeem(address redeemer, address wallet)",
  "error CurveNotDefault(uint256 curveId, uint256 defaultCurveId)",
  "error CurveCountMismatch(uint256 curves, uint256 termIds)",
  "error CapExceeded(uint256 value, uint256 capPerQuest)",
  "error InvalidTimestamp(bytes data)",
  "error ScheduleAtomMissing(bytes32 atomId)",
  "error ScheduleTripleMissing(bytes32 questId, bytes32 predicateId, bytes32 atomId)",
  "error ScheduleTripleNotPositive(bytes32 tripleId)",
  "error NotAnAdmin(address account)",
  "error ScheduleNotHeld(bytes32 tripleId, address admin)",
  "error OutsideDelegationWindow(bytes32 questId, uint256 start, uint256 end, uint256 timestamp)",
  "error DelegationAlreadyUsed(bytes32 delegationHash, bytes32 questId)",
  "error ManagerLinkNotFromVotingAccount(address delegator, address votingAccount)",
  "error DelegateLinkDisabled(bytes32 delegateLink)",
]);

type Reads = Pick<PublicClient, "readContract">;

export type EntryWitness =
  | { kind: "ok"; questId: Hex; entryOf: (termId: Hex) => Hex | undefined }
  | { kind: "empty" }
  | { kind: "not-a-triple"; termId: Hex }
  | { kind: "mixed-quests" };

/**
 * The quest and the entry behind each term id of a vote, read on chain: each
 * term id is `(entry, best of, quest)` or its counter-triple, and the
 * MultiVault's `triple(id)` returns the atoms of either (zeros for anything
 * else). All the term ids must name one quest: the args carry one. Whether the
 * predicate is `best of` and the quest is in the domain, the enforcer checks.
 */
export async function readEntryWitness(
  client: Reads,
  { multivault, termIds }: { multivault: Address; termIds: readonly Hex[] },
): Promise<EntryWitness> {
  if (termIds.length === 0) return { kind: "empty" };
  const atoms = await Promise.all(
    termIds.map((id) =>
      client.readContract({
        address: multivault,
        abi: multivaultV2Abi,
        functionName: "triple",
        args: [id],
      }),
    ),
  );
  const missing = atoms.findIndex(([entry]) => entry === zeroHash);
  if (missing >= 0) return { kind: "not-a-triple", termId: termIds[missing] };
  const questId = atoms[0][2];
  if (
    atoms.some(([, , quest]) => quest.toLowerCase() !== questId.toLowerCase())
  )
    return { kind: "mixed-quests" };
  const entries = new Map(
    termIds.map((id, i) => [id.toLowerCase(), atoms[i][0]]),
  );
  return {
    kind: "ok",
    questId,
    entryOf: (id) => entries.get(id.toLowerCase()),
  };
}

/**
 * Each delegation's use flag on the quest, under the canonical
 * DelegationManager: set by the first delegated deposit through it (ADR 0004).
 */
export async function readUsedFlags(
  client: Reads,
  {
    config,
    questId,
    hashes,
  }: { config: QuestVoteEnforcerConfig; questId: Hex; hashes: readonly Hex[] },
): Promise<Record<Hex, boolean>> {
  const flags = await Promise.all(
    hashes.map((hash) =>
      client.readContract({
        address: config.enforcer,
        abi: questVoteEnforcerAbi,
        functionName: "isUsed",
        args: [FRAMEWORK.delegationManager, hash, questId],
      }),
    ),
  );
  return Object.fromEntries(hashes.map((hash, i) => [hash, flags[i]]));
}
