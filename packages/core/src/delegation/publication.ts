import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  encodeFunctionData,
  getAddress,
  hashTypedData,
  isAddress,
  isAddressEqual,
  isHex,
  parseAbi,
  size,
  stringToHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import { GET_ATOMS_BY_LABEL } from "../intuition/queries";
import { MANAGER_VERSIONS } from "../quests/resolution";
import type { GraphqlRequest } from "../quests/schedule";
import {
  deriveDelegationAccount,
  multiSigDeleGatorAbi,
} from "./delegation-account";
import { delegateLinkOf, type DelegateLinkResult } from "./manager-link";
import {
  decodeEnforcerTerms,
  type AccountPredicates,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { delegationTypedData, type SignedDelegation } from "./signing";
import type { WalletCall } from "./voting-account";

/**
 * Publication of a signed delegation or relay on the graph
 * (spec/plan/quest-delegation.md "Delegations", ADRs 0004, 0014): a pinned
 * Thing whose description carries the delegation, linked to the delegate's
 * account atom by `(delegation, <delegates to>, account)`. Payload version 2
 * carries the chains through the delegation account, the triple naming the
 * delegate's wallet (ADR 0041); version 1 is the wallet model, unreadable to
 * the version-2 readers (ADR 0047). A manager link is published as `(wallet,
 * has delegation manager, L)` instead (ADR 0053). The account-link triple ties
 * a wallet to its voting account (spec/plan/delegation-account.md "Ontology").
 */

/** The predicate's label, a placeholder until Jeremie names it (plan, open point 1). */
export const DELEGATES_TO_LABEL = "delegates to";

/** The fields the app's pin route takes, all present (intuition skill). */
export type PinnableDelegation = {
  name: string;
  description: string;
  image: string;
  url: string;
};

/** Pins a Thing and returns its `ipfs://` URI; the hooks pass the app's pin route. */
export type PinThing = (thing: PinnableDelegation) => Promise<string>;

/**
 * A published delegation and the chain it was signed for: payload version 1,
 * the wallet model.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `ManagerPublication`.
 */
export type Publication = { chainId: number; delegation: SignedDelegation };

const PAYLOAD_TYPE = "quest-delegation";
const PAYLOAD_VERSION = 1;
/** Chains through the delegation account (ADRs 0041, 0047): a version-1 payload no longer reads. */
const MANAGER_PAYLOAD_VERSION = 2;

const isRelay = (delegation: Delegation) =>
  delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase();

/**
 * The Thing the app pins for a signed delegation of the wallet model; `args` and the hash stay out (ADR 0014).
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `encodeManagerPublication`.
 */
export function encodePublication({
  chainId,
  delegation,
}: Publication): PinnableDelegation {
  if (delegation.signature === "0x")
    throw new Error("Only a signed delegation is published");
  const hash = getDelegationHashOffchain(delegation);
  const payload = {
    type: PAYLOAD_TYPE,
    version: PAYLOAD_VERSION,
    chainId,
    delegation: {
      delegate: delegation.delegate,
      delegator: delegation.delegator,
      authority: delegation.authority,
      caveats: delegation.caveats.map(({ enforcer, terms }) => ({
        enforcer,
        terms,
      })),
      salt: delegation.salt,
      signature: delegation.signature,
    },
  };
  return {
    name: `Quest ${isRelay(delegation) ? "relay" : "delegation"} ${hash}`,
    description: JSON.stringify(payload),
    image: "",
    url: "",
  };
}

const hex = z.string().refine((v) => isHex(v), "not hex");
const signature = hex.refine((v) => v.length > 2, "empty signature");
const bytes32 = hex.refine((v) => size(v as Hex) === 32, "not 32 bytes"); // refined to hex just above
const address = z
  .string()
  .refine((v) => isAddress(v), "not an address")
  .transform((v) => getAddress(v));

const payloadSchema = z.object({
  type: z.literal(PAYLOAD_TYPE),
  version: z.literal(PAYLOAD_VERSION),
  chainId: z.number().int().positive(),
  delegation: z.object({
    delegate: address,
    delegator: address,
    authority: bytes32,
    caveats: z.array(z.object({ enforcer: address, terms: hex })),
    salt: hex,
    signature,
  }),
});

/**
 * The version-1 publication a pinned description carries, or null when it is not one (`unreadable`).
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `decodeManagerPublication`.
 */
export function decodePublication(
  description: string | null | undefined,
): Publication | null {
  if (!description) return null;
  let json: unknown;
  try {
    json = JSON.parse(description);
  } catch {
    return null;
  }
  const parsed = payloadSchema.safeParse(json);
  if (!parsed.success) return null;
  const { chainId, delegation: raw } = parsed.data;
  // every hex field was checked by the schema above
  const delegation: Delegation = {
    delegate: raw.delegate,
    delegator: raw.delegator,
    authority: raw.authority as Hex,
    caveats: raw.caveats.map((c) => ({
      enforcer: c.enforcer,
      terms: c.terms as Hex,
      args: "0x" as Hex,
    })),
    salt: raw.salt as Hex,
    signature: raw.signature as Hex,
  };
  return {
    chainId,
    delegation: { ...delegation, hash: getDelegationHashOffchain(delegation) },
  };
}

/** What a version-2 payload carries: a delegation or relay between DAs, or a wallet's manager link (spec/plan/delegation-account.md "Chains"). */
export type PublicationKind = "delegation" | "relay" | "manager-link";

/**
 * A published link of a chain through the delegation account (payload version
 * 2, ADRs 0041, 0047). The signed delegation names DAs; the payload adds what
 * a reader keyed by wallet needs, each checked by `checkManagerPublication`:
 */
export type ManagerPublication = {
  chainId: number;
  kind: PublicationKind;
  /**
   * The wallet that signs it: the owner for a delegation and a manager link,
   * the carrier for a relay. The delegator is one of its DAs (its voting
   * account for a manager link). Relays and cycle edges are keyed by it.
   */
  from: Address;
  /**
   * The wallet the triple names as its object (ADR 0041): the delegate's for a
   * delegation or relay, the owner's own for a manager link. The delegate is
   * one of its DAs v1..`MANAGER_VERSIONS`.
   */
  to: Address;
  delegation: SignedDelegation;
};

const KIND_NAMES: Record<PublicationKind, string> = {
  delegation: "delegation",
  relay: "relay",
  "manager-link": "manager link",
};

/** A manager link stands at the root; a delegation stands on a manager link and a relay on its parent. */
const kindFitsAuthority = (kind: PublicationKind, delegation: Delegation) =>
  (kind === "manager-link") === !isRelay(delegation);

/** The Thing the app pins for a link of a chain through the delegation account; `args` and the hash stay out (ADR 0014). */
export function encodeManagerPublication({
  chainId,
  kind,
  from,
  to,
  delegation,
}: ManagerPublication): PinnableDelegation {
  if (delegation.signature === "0x")
    throw new Error("Only a signed delegation is published");
  if (!kindFitsAuthority(kind, delegation))
    throw new Error(`A ${KIND_NAMES[kind]} does not have this authority`);
  const hash = getDelegationHashOffchain(delegation);
  const payload = {
    type: PAYLOAD_TYPE,
    version: MANAGER_PAYLOAD_VERSION,
    chainId,
    kind,
    from: getAddress(from),
    to: getAddress(to),
    delegation: {
      delegate: delegation.delegate,
      delegator: delegation.delegator,
      authority: delegation.authority,
      caveats: delegation.caveats.map(({ enforcer, terms }) => ({
        enforcer,
        terms,
      })),
      salt: delegation.salt,
      signature: delegation.signature,
    },
  };
  return {
    name: `Quest ${KIND_NAMES[kind]} ${hash}`,
    description: JSON.stringify(payload),
    image: "",
    url: "",
  };
}

const managerPayloadSchema = payloadSchema.extend({
  version: z.literal(MANAGER_PAYLOAD_VERSION),
  kind: z.enum(["delegation", "relay", "manager-link"]),
  from: address,
  to: address,
});

/**
 * The version-2 publication a pinned description carries, or null when it is
 * not one (`unreadable`): a version-1 payload is unreadable (ADR 0047), and
 * so is a kind its authority contradicts.
 */
export function decodeManagerPublication(
  description: string | null | undefined,
): ManagerPublication | null {
  if (!description) return null;
  let json: unknown;
  try {
    json = JSON.parse(description);
  } catch {
    return null;
  }
  const parsed = managerPayloadSchema.safeParse(json);
  if (!parsed.success) return null;
  const { chainId, kind, from, to, delegation: raw } = parsed.data;
  // every hex field was checked by the schema above
  const delegation: Delegation = {
    delegate: raw.delegate,
    delegator: raw.delegator,
    authority: raw.authority as Hex,
    caveats: raw.caveats.map((c) => ({
      enforcer: c.enforcer,
      terms: c.terms as Hex,
      args: "0x" as Hex,
    })),
    salt: raw.salt as Hex,
    signature: raw.signature as Hex,
  };
  if (!kindFitsAuthority(kind, delegation)) return null;
  return {
    chainId,
    kind,
    from,
    to,
    delegation: { ...delegation, hash: getDelegationHashOffchain(delegation) },
  };
}

export type ManagerPublicationFault =
  | { kind: "other-chain"; chainId: number }
  /** A delegation or relay without 160-byte `QuestVoteEnforcer` terms of this deployment (ADR 0039). */
  | { kind: "terms" }
  /** A manager link `delegateLinkOf` refuses for its wallet. */
  | {
      kind: "manager-link";
      reason: Extract<DelegateLinkResult, { ok: false }>["reason"];
    }
  /** A delegation or manager link whose `from` is not the owner its terms name, or a manager link naming another wallet as object. */
  | { kind: "not-the-owner"; from: Address; owner: Address }
  /** The signed delegate is not one of the DAs v1..`MANAGER_VERSIONS` of the wallet the triple names (ADR 0041). */
  | { kind: "delegate-not-a-manager"; delegate: Address; wallet: Address }
  /** The delegator is not one of the DAs of the wallet said to sign it. */
  | { kind: "delegator-not-a-manager"; delegator: Address; wallet: Address }
  /** The delegator DA does not accept the signature (ERC-1271), or does not exist yet. */
  | { kind: "bad-signature" };

export type ManagerPublicationCheck =
  | { ok: true }
  | { ok: false; fault: ManagerPublicationFault };

/** DAs v1..`MANAGER_VERSIONS` per chain and wallet: a pure CREATE2 computation, kept once asked. */
const managerAddresses = new Map<string, Promise<Address[]>>();

/** The DA addresses v1..`MANAGER_VERSIONS` of `wallet` (ADR 0044), v1 first. */
export function managerAddressesOf(
  chainId: number,
  wallet: Address,
): Promise<Address[]> {
  const key = `${chainId}:${wallet.toLowerCase()}`;
  const known = managerAddresses.get(key);
  if (known) return known;
  const derived = Promise.all(
    Array.from({ length: MANAGER_VERSIONS }, (_, i) =>
      deriveDelegationAccount(chainId, wallet, i + 1).then((dm) => dm.address),
    ),
  );
  managerAddresses.set(key, derived);
  return derived;
}

/** Whether `account` is one of `wallet`'s DAs v1..`MANAGER_VERSIONS`. */
export async function isManagerOf(
  chainId: number,
  wallet: Address,
  account: Address,
): Promise<boolean> {
  return (await managerAddressesOf(chainId, wallet)).some((dm) =>
    isAddressEqual(dm, account),
  );
}

const erc1271Abi = parseAbi([
  "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
]);
const ERC1271_MAGIC = "0x1626ba7e";

/** Whether the delegator (a deployed DA) accepts the delegation's signature, as the DelegationManager asks it (ERC-1271). */
async function delegatorAccepts(
  client: Pick<PublicClient, "readContract">,
  delegation: Delegation,
  chainId: number,
): Promise<boolean> {
  const answer = await client
    .readContract({
      address: delegation.delegator,
      abi: erc1271Abi,
      functionName: "isValidSignature",
      args: [
        hashTypedData(delegationTypedData(delegation, chainId)),
        delegation.signature,
      ],
    })
    // a DA with no code, or one that reverts on the signature, refuses it as the DelegationManager would
    .catch(() => null);
  return answer?.toLowerCase() === ERC1271_MAGIC;
}

/**
 * Whether a version-2 publication is what it says (ADR 0041), before its
 * chain is rebuilt: for this chain; a manager link `delegateLinkOf` accepts
 * for `from`, naming `from` as object; a delegation or relay with 160-byte
 * terms, whose delegate is a DA of `to`, whose delegator is a DA of `from`
 * (the owner its terms name, for a delegation), and whose signature the
 * delegator DA accepts. The manager link's signature by the wallet is
 * `activeManager`'s and the chain verifier's check.
 */
export async function checkManagerPublication(
  client: Pick<PublicClient, "readContract">,
  config: QuestVoteEnforcerConfig,
  { chainId, kind, from, to, delegation }: ManagerPublication,
): Promise<ManagerPublicationCheck> {
  const fail = (fault: ManagerPublicationFault): ManagerPublicationCheck => ({
    ok: false,
    fault,
  });
  if (chainId !== config.chainId) return fail({ kind: "other-chain", chainId });
  if (kind === "manager-link") {
    if (!isAddressEqual(from, to))
      return fail({ kind: "not-the-owner", from, owner: to });
    const shape = await delegateLinkOf(config, from, delegation);
    if (!shape.ok) return fail({ kind: "manager-link", reason: shape.reason });
    if (!(await isManagerOf(chainId, to, delegation.delegate))) {
      return fail({
        kind: "delegate-not-a-manager",
        delegate: getAddress(delegation.delegate),
        wallet: to,
      });
    }
    return { ok: true };
  }
  const [caveat] = delegation.caveats;
  const terms =
    caveat && isAddressEqual(caveat.enforcer, config.enforcer)
      ? decodeEnforcerTerms(caveat.terms)
      : null;
  if (terms?.kind !== "linked" || !isAddressEqual(terms.manager, zeroAddress))
    return fail({ kind: "terms" });
  if (kind === "delegation" && !isAddressEqual(terms.wallet, from))
    return fail({
      kind: "not-the-owner",
      from,
      owner: getAddress(terms.wallet),
    });
  if (!(await isManagerOf(chainId, to, delegation.delegate))) {
    return fail({
      kind: "delegate-not-a-manager",
      delegate: getAddress(delegation.delegate),
      wallet: to,
    });
  }
  if (!(await isManagerOf(chainId, from, delegation.delegator))) {
    return fail({
      kind: "delegator-not-a-manager",
      delegator: getAddress(delegation.delegator),
      wallet: from,
    });
  }
  if (!(await delegatorAccepts(client, delegation, chainId)))
    return fail({ kind: "bad-signature" });
  return { ok: true };
}

/**
 * Whether `account`, asking the Quest publisher to publish, signs for the
 * publication's delegator (spec "Reading and attribution"): a signer of the
 * delegator DA (the wallet or one of its browser keys) for a delegation or
 * relay, the wallet itself for its manager link. A DA with no code has no
 * signer. Check the publication with `checkManagerPublication` as well.
 */
export async function signsForDelegator(
  client: Pick<PublicClient, "readContract">,
  { kind, from, delegation }: ManagerPublication,
  account: Address,
): Promise<boolean> {
  if (kind === "manager-link") return isAddressEqual(account, from);
  return (
    client
      .readContract({
        address: delegation.delegator,
        abi: multiSigDeleGatorAbi,
        functionName: "isSigner",
        args: [account],
      })
      // no code at the delegator: nobody signs for it
      .catch(() => false)
  );
}

export type DelegatesTo =
  | { kind: "found"; predicateId: Hex }
  | { kind: "predicate-missing"; label: string };

const atomsByLabelSchema = z.object({
  atoms: z.array(z.object({ term_id: bytes32, type: z.string() })),
});

/**
 * The `delegates to` predicate's term_id, resolved at runtime as the app
 * resolves its other predicates (`findCanonicalAtomByLabel`): a structured
 * atom with the exact label, most used first; a plain-string atom does not
 * count. None is `predicate-missing`: the app never invents an id (plan, open point 1).
 */
export async function resolveDelegatesTo(
  gql: GraphqlRequest,
): Promise<DelegatesTo> {
  const { atoms } = atomsByLabelSchema.parse(
    await gql(GET_ATOMS_BY_LABEL, { label: DELEGATES_TO_LABEL, limit: 10 }),
  );
  const atom = atoms.find((a) => a.type !== "TextObject");
  // refined to 32-byte hex by the schema
  return atom
    ? { kind: "found", predicateId: atom.term_id as Hex }
    : { kind: "predicate-missing", label: DELEGATES_TO_LABEL };
}

const previewAbi = parseAbi([
  "function previewAtomCreate(bytes32 termId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFixedFees, uint256 assetsAfterFees)",
  "function previewTripleCreate(bytes32 termId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFixedFees, uint256 assetsAfterFees)",
]);

/** What each publishing call creates, in the order of `calls`. */
export type PublishPart =
  | { kind: "atoms"; atoms: Array<"delegation" | "account"> }
  | { kind: "triple" };

export type PublishPlan =
  | {
      kind: "ready";
      calls: WalletCall[];
      parts: PublishPart[];
      delegationAtomId: Hex;
      tripleId: Hex;
    }
  | { kind: "pin-failed"; reason: string };

type PrepareArgs = {
  client: Pick<PublicClient, "readContract">;
  pin: PinThing;
  multivault: Address;
  predicateId: Hex;
  /** Deposited on the triple on top of its cost, so its creator holds a position (the Quest publisher, ADR 0027). */
  stake?: bigint;
};

/**
 * The signer's transactions that publish `publication`: pin the payload, then
 * `createAtoms` (the delegation atom and, if missing, the delegate's account
 * atom, its data the checksummed address) and `createTriples`, each at the
 * cost read on chain and previewed first; existing terms are skipped
 * (intuition skill, ADR 0014). A failed pin sends nothing.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `prepareManagerPublication`.
 */
export function preparePublication({
  publication,
  ...args
}: PrepareArgs & { publication: Publication }): Promise<PublishPlan> {
  return prepareClaim(
    args,
    encodePublication(publication),
    publication.delegation.delegate,
  );
}

/**
 * The transactions that publish a delegation or relay through the delegation
 * account, as `preparePublication`, the triple's object being the wallet the
 * publication names (`to`), never a DA (ADR 0041). A manager link is
 * published by `prepareManagerLinkPublication` (ADR 0053).
 */
export function prepareManagerPublication({
  publication,
  ...args
}: PrepareArgs & { publication: ManagerPublication }): Promise<PublishPlan> {
  if (publication.kind === "manager-link")
    throw new Error(
      "A manager link is published under has delegation manager (ADR 0053)",
    );
  return prepareClaim(
    args,
    encodeManagerPublication(publication),
    publication.to,
    "thing-first",
  );
}

/**
 * The transactions that publish a wallet's manager link as `(wallet, has
 * delegation account, L)`, `L` the atom of its pinned v2 payload (ADR 0053):
 * `predicateId` is the manifest's `has delegation manager`. Pinned, created
 * and previewed as `preparePublication`.
 */
export function prepareManagerLinkPublication({
  publication,
  ...args
}: PrepareArgs & { publication: ManagerPublication }): Promise<PublishPlan> {
  if (publication.kind !== "manager-link")
    throw new Error(
      "Only a manager link is published under has delegation manager (ADR 0053)",
    );
  return prepareClaim(
    args,
    encodeManagerPublication(publication),
    publication.from,
    "account-first",
  );
}

/** Which side of the triple the payload's atom stands on: subject (`delegates to`) or object (`has delegation manager`). */
type ClaimOrder = "thing-first" | "account-first";

async function prepareClaim(
  { client, pin, multivault, predicateId, stake = 0n }: PrepareArgs,
  thing: PinnableDelegation,
  account: Address,
  order: ClaimOrder = "thing-first",
): Promise<PublishPlan> {
  let uri: string;
  try {
    uri = await pin(thing);
  } catch (error) {
    return {
      kind: "pin-failed",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (!uri.startsWith("ipfs://"))
    return { kind: "pin-failed", reason: "The pin returned no ipfs:// URI" };

  const vault = { address: multivault, abi: multivaultV2Abi } as const;
  const atomDatas = [stringToHex(uri), stringToHex(getAddress(account))];
  const [atomCost, tripleCost, ...atomIds] = await Promise.all([
    client.readContract({ ...vault, functionName: "getAtomCost" }),
    client.readContract({ ...vault, functionName: "getTripleCost" }),
    ...atomDatas.map((data) =>
      client.readContract({
        ...vault,
        functionName: "calculateAtomId",
        args: [data],
      }),
    ),
  ]);
  const [delegationAtomId, accountAtomId] = atomIds;
  const [subjectId, objectId] =
    order === "thing-first"
      ? [delegationAtomId, accountAtomId]
      : [accountAtomId, delegationAtomId];
  const tripleId = await client.readContract({
    ...vault,
    functionName: "calculateTripleId",
    args: [subjectId, predicateId, objectId],
  });
  const [delegationExists, accountExists, tripleExists] = await Promise.all(
    [delegationAtomId, accountAtomId, tripleId].map((id) =>
      client.readContract({
        ...vault,
        functionName: "isTermCreated",
        args: [id],
      }),
    ),
  );

  const missing = atomDatas.filter(
    (_, i) => ![delegationExists, accountExists][i],
  );
  const missingIds = atomIds.filter(
    (_, i) => ![delegationExists, accountExists][i],
  );
  const preview = { address: multivault, abi: previewAbi } as const;
  for (const id of missingIds) {
    await client.readContract({
      ...preview,
      functionName: "previewAtomCreate",
      args: [id, atomCost],
    });
  }
  if (!tripleExists) {
    await client.readContract({
      ...preview,
      functionName: "previewTripleCreate",
      args: [tripleId, tripleCost + stake],
    });
  }

  const calls: WalletCall[] = [];
  const parts: PublishPart[] = [];
  if (missing.length > 0) {
    parts.push({
      kind: "atoms",
      atoms: (["delegation", "account"] as const).filter(
        (_, i) => ![delegationExists, accountExists][i],
      ),
    });
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createAtoms",
        args: [missing, missing.map(() => atomCost)],
      }),
      value: atomCost * BigInt(missing.length),
    });
  }
  if (!tripleExists) {
    parts.push({ kind: "triple" });
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createTriples",
        args: [[subjectId], [predicateId], [objectId], [tripleCost + stake]],
      }),
      value: tripleCost + stake,
    });
  }
  return { kind: "ready", calls, parts, delegationAtomId, tripleId };
}

/** A triple tying a wallet to one of its accounts (spec/plan/delegation-account.md "Ontology"). */
export type AccountLinkTriple = {
  kind: "voting-account";
  subject: Address;
  predicateId: Hex;
  object: Address;
};

/**
 * `(wallet, has voting account, VA)`, only when the manifest names its
 * predicate (`deployed.predicates`): the app never invents a term id. The DA
 * is named by the published manager link, `(wallet, has delegation manager,
 * L)`, not by a triple of its own (ADR 0053).
 */
export function accountLinkTriples({
  predicates,
  wallet,
  votingAccount,
}: {
  predicates: AccountPredicates;
  wallet: Address;
  votingAccount: Address;
}): AccountLinkTriple[] {
  if (!predicates.hasVotingAccountId) return [];
  return [
    {
      kind: "voting-account",
      subject: getAddress(wallet),
      predicateId: predicates.hasVotingAccountId,
      object: getAddress(votingAccount),
    },
  ];
}

/**
 * The transactions that write `triples`: one `createAtoms` for the account
 * atoms missing (data: the checksummed address), one `createTriples` for the
 * triples missing, each at the cost read on chain and previewed first
 * (intuition skill). Nothing when everything exists.
 */
export async function prepareAccountLinks({
  client,
  multivault,
  triples,
  stake = 0n,
}: {
  client: Pick<PublicClient, "readContract">;
  multivault: Address;
  triples: readonly AccountLinkTriple[];
  /** Deposited on each triple on top of its cost (the Quest publisher's position, ADR 0027). */
  stake?: bigint;
}): Promise<WalletCall[]> {
  if (triples.length === 0) return [];
  const vault = { address: multivault, abi: multivaultV2Abi } as const;
  const preview = { address: multivault, abi: previewAbi } as const;
  const accounts = [
    ...new Set(
      triples.flatMap((t) => [getAddress(t.subject), getAddress(t.object)]),
    ),
  ];
  const datas = accounts.map((a) => stringToHex(a));
  const [atomCost, tripleCost, ...atomIds] = await Promise.all([
    client.readContract({ ...vault, functionName: "getAtomCost" }),
    client.readContract({ ...vault, functionName: "getTripleCost" }),
    ...datas.map((data) =>
      client.readContract({
        ...vault,
        functionName: "calculateAtomId",
        args: [data],
      }),
    ),
  ]);
  const idOf = (account: Address) =>
    atomIds[accounts.indexOf(getAddress(account))];
  const tripleIds = await Promise.all(
    triples.map((t) =>
      client.readContract({
        ...vault,
        functionName: "calculateTripleId",
        args: [idOf(t.subject), t.predicateId, idOf(t.object)],
      }),
    ),
  );
  const exists = await Promise.all(
    [...atomIds, ...tripleIds].map((id) =>
      client.readContract({
        ...vault,
        functionName: "isTermCreated",
        args: [id],
      }),
    ),
  );
  const missingAtoms = accounts.flatMap((_, i) => (exists[i] ? [] : [i]));
  const missingTriples = triples.flatMap((_, i) =>
    exists[accounts.length + i] ? [] : [i],
  );
  for (const i of missingAtoms)
    await client.readContract({
      ...preview,
      functionName: "previewAtomCreate",
      args: [atomIds[i], atomCost],
    });
  for (const i of missingTriples) {
    await client.readContract({
      ...preview,
      functionName: "previewTripleCreate",
      args: [tripleIds[i], tripleCost + stake],
    });
  }

  const calls: WalletCall[] = [];
  if (missingAtoms.length > 0) {
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createAtoms",
        args: [
          missingAtoms.map((i) => datas[i]),
          missingAtoms.map(() => atomCost),
        ],
      }),
      value: atomCost * BigInt(missingAtoms.length),
    });
  }
  if (missingTriples.length > 0) {
    const missing = missingTriples.map((i) => triples[i]);
    calls.push({
      to: multivault,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createTriples",
        args: [
          missing.map((t) => idOf(t.subject)),
          missing.map((t) => t.predicateId),
          missing.map((t) => idOf(t.object)),
          missing.map(() => tripleCost + stake),
        ],
      }),
      value: (tripleCost + stake) * BigInt(missing.length),
    });
  }
  return calls;
}
