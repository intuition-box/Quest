import {
  ANY_BENEFICIARY,
  ROOT_AUTHORITY,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  getAddress,
  hashTypedData,
  isAddressEqual,
  parseAbi,
  recoverTypedDataAddress,
  size,
  sliceHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { FRAMEWORK } from "./framework";
import { isManagerLinkLive } from "./manager-link";
import {
  decodeEnforcerTerms,
  decodeQuestVoteTerms,
  LINKED_TERMS_LENGTH,
  MANAGER_TERMS_LENGTH,
  type EnforcerTerms,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { delegationTypedData } from "./signing";
import { deriveVotingAccount } from "./voting-account";

/**
 * Checks a chain before the app redeems it: what the DelegationManager and
 * `QuestVoteEnforcer` will check (signatures, links, authority, revocation,
 * the manager link's voting account, the delegate links), plus what only the
 * app knows (every link carries the caveat set the app signs, ADR 0012).
 * A chain runs leaf to root `[relay…, delegation, manager link]`; an own vote
 * is the manager link alone, redeemed by the DA it names (spec
 * plan/delegation-account.md "Chains", ADRs 0033, 0039). A published
 * delegation is never trusted unverified. Verdicts are values; a failed
 * network read rejects. `verifyChain` and `checkChainShape` keep the wallet
 * model for today's hooks until step 5 (ADR 0047).
 */

export type ChainFault =
  | { kind: "empty" }
  | { kind: "any-delegate"; index: number }
  | { kind: "not-the-redeemer"; delegate: Address; redeemer: Address }
  | { kind: "broken-authority"; index: number }
  | { kind: "broken-link"; index: number }
  | { kind: "not-rooted" }
  /** Not the caveat set the app signs: a manager link at the root, a delegation or relay with no manager above it. */
  | { kind: "caveats"; index: number }
  /** An address word of the terms has non-zero upper bytes: viem decodes it, Solidity's `abi.decode` reverts. */
  | { kind: "non-canonical-terms"; index: number }
  /** A link names another owner's wallet than the root's. */
  | { kind: "mixed-owners"; index: number }
  /** The manager link's delegate is not the DA its terms name. */
  | { kind: "delegate-not-manager"; delegate: Address; manager: Address }
  /** The manager link's domain is not the collection (spec "Chains"). */
  | { kind: "manager-link-domain"; domainId: Hex }
  /** A delegation to the owner itself (its wallet, or its DA): not a delegation, the owner votes its own voice (ADR 0012). */
  | { kind: "self-delegation" }
  /** The root's delegator is not the voting account of its wallet; on a manager link the enforcer reverts `ManagerLinkNotFromVotingAccount`. */
  | { kind: "root-not-voting-account"; delegator: Address; expected: Address }
  | { kind: "bad-signature"; index: number }
  | { kind: "disabled"; index: number; hash: Hex }
  /** The delegate's manager link a link names is disabled: the enforcer reverts `DelegateLinkDisabled` (ADR 0039). */
  | { kind: "delegate-link-disabled"; index: number; delegateLink: Hex };

export type ChainCheck =
  | { ok: true; owner: Address; hashes: Hex[] }
  | { ok: false; fault: ChainFault };

/** The framework's ANY_DELEGATE. */
const ANY_DELEGATE = ANY_BENEFICIARY;
const ERC1271_MAGIC = "0x1626ba7e";
const WORD = 32;
/** The address words of manager-link and linked terms: `wallet` (word 0) and `manager` (word 3). */
const ADDRESS_WORDS = [0, 3];

const readAbi = parseAbi([
  "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/** The delegation's EIP-712 struct hash, as the DelegationManager computes it; args are not part of it. */
export function delegationHash(delegation: Delegation): Hex {
  return getDelegationHashOffchain(delegation);
}

const fail = (fault: ChainFault): ChainCheck => ({ ok: false, fault });

/** The owner a link's caveats name, when they are `[QuestVoteEnforcer]` or `[QuestVoteEnforcer, TimestampEnforcer]`. */
function linkOwner(
  link: Delegation,
  config: QuestVoteEnforcerConfig,
): Address | null {
  const [enforcer, expiry, ...rest] = link.caveats;
  if (
    !enforcer ||
    rest.length > 0 ||
    !isAddressEqual(enforcer.enforcer, config.enforcer)
  )
    return null;
  if (
    expiry &&
    (!isAddressEqual(expiry.enforcer, FRAMEWORK.enforcers.timestamp) ||
      size(expiry.terms) !== 32)
  )
    return null;
  const terms = decodeQuestVoteTerms(enforcer.terms);
  return terms ? getAddress(terms.wallet) : null;
}

/**
 * The chain's shape, from the delegations alone: the leaf names the redeemer,
 * each link stands on its parent (authority, delegator = parent's delegate),
 * the root on `ROOT_AUTHORITY`, and every link carries the Quest caveat set
 * naming one owner.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047).
 */
export function checkChainShape(
  chain: Delegation[],
  { redeemer, config }: { redeemer: Address; config: QuestVoteEnforcerConfig },
): ChainCheck {
  if (chain.length === 0) return fail({ kind: "empty" });
  const anyIndex = chain.findIndex((link) =>
    isAddressEqual(link.delegate, ANY_DELEGATE),
  );
  if (anyIndex >= 0) return fail({ kind: "any-delegate", index: anyIndex });
  if (!isAddressEqual(chain[0].delegate, redeemer))
    return fail({
      kind: "not-the-redeemer",
      delegate: chain[0].delegate,
      redeemer,
    });
  const hashes = chain.map(delegationHash);
  for (let i = 0; i < chain.length - 1; i++) {
    if (chain[i].authority.toLowerCase() !== hashes[i + 1].toLowerCase())
      return fail({ kind: "broken-authority", index: i });
    if (!isAddressEqual(chain[i].delegator, chain[i + 1].delegate))
      return fail({ kind: "broken-link", index: i });
  }
  const root = chain[chain.length - 1];
  if (root.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase())
    return fail({ kind: "not-rooted" });

  const owners = chain.map((link) => linkOwner(link, config));
  const badIndex = owners.findIndex((owner) => owner === null);
  if (badIndex >= 0) return fail({ kind: "caveats", index: badIndex });
  const owner = owners[owners.length - 1] as Address; // every entry is non-null past the check above
  const mixed = owners.findIndex((o) => !o || !isAddressEqual(o, owner));
  if (mixed >= 0) return fail({ kind: "mixed-owners", index: mixed });
  if (isAddressEqual(root.delegate, owner))
    return fail({ kind: "self-delegation" });
  return { ok: true, owner, hashes };
}

/**
 * Whether the DelegationManager will accept a link's signature: by ECDSA when
 * the delegator has no code (a wallet), by ERC-1271 `isValidSignature` over
 * the typed-data hash otherwise (a voting account or a DA). A revert is a refusal.
 * The code and the ERC-1271 answer are read together, one round trip: the
 * answer of a code-less delegator is ignored.
 */
async function checkSignature(
  client: Pick<PublicClient, "getCode" | "readContract">,
  delegation: Delegation,
  chainId: number,
): Promise<boolean> {
  const typedData = delegationTypedData(delegation, chainId);
  const [code, erc1271] = await Promise.all([
    client.getCode({ address: delegation.delegator }),
    client
      .readContract({
        address: delegation.delegator,
        abi: readAbi,
        functionName: "isValidSignature",
        args: [hashTypedData(typedData), delegation.signature],
      })
      // a voting account that reverts on the signature refuses it, as the delegation account would; a wallet has no answer
      .catch(() => null),
  ]);
  if (!code || code === "0x") {
    const signer = await recoverTypedDataAddress({
      ...typedData,
      signature: delegation.signature,
    }).catch(() => null);
    return !!signer && isAddressEqual(signer, delegation.delegator);
  }
  return erc1271?.toLowerCase() === ERC1271_MAGIC;
}

/**
 * The full check of a chain before redeeming it: shape, the root is the
 * owner's voting account (derived from the wallet its terms name), every
 * signature, and no link disabled on the DelegationManager.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047).
 */
export async function verifyChain(
  client: Pick<PublicClient, "getCode" | "readContract">,
  chain: Delegation[],
  { redeemer, config }: { redeemer: Address; config: QuestVoteEnforcerConfig },
): Promise<ChainCheck> {
  const shape = checkChainShape(chain, { redeemer, config });
  if (!shape.ok) return shape;

  const root = chain[chain.length - 1];
  const expected = (await deriveVotingAccount(config.chainId, shape.owner))
    .address;
  if (!isAddressEqual(root.delegator, expected))
    return fail({
      kind: "root-not-voting-account",
      delegator: root.delegator,
      expected,
    });

  // signatures and revocations read together: one round trip for the whole chain
  const [signatures, disabled] = await Promise.all([
    Promise.all(
      chain.map((link) => checkSignature(client, link, config.chainId)),
    ),
    Promise.all(
      shape.hashes.map((hash) =>
        client.readContract({
          address: FRAMEWORK.delegationManager,
          abi: readAbi,
          functionName: "disabledDelegations",
          args: [hash],
        }),
      ),
    ),
  ]);
  const badSignature = signatures.indexOf(false);
  if (badSignature >= 0)
    return fail({ kind: "bad-signature", index: badSignature });
  const disabledIndex = disabled.indexOf(true);
  if (disabledIndex >= 0)
    return fail({
      kind: "disabled",
      index: disabledIndex,
      hash: shape.hashes[disabledIndex],
    });
  return shape;
}

type ManagerLinkTermsOf = Extract<EnforcerTerms, { kind: "manager-link" }>;
type LinkedTermsOf = Extract<EnforcerTerms, { kind: "linked" }>;
type LinkTerms =
  | { ok: true; terms: ManagerLinkTermsOf | LinkedTermsOf }
  | { ok: false; fault: ChainFault };

/** Whether every address word of `terms` has zero upper 12 bytes, as Solidity's `abi.decode` requires. */
function hasCanonicalAddresses(terms: Hex): boolean {
  return ADDRESS_WORDS.every(
    (word) => BigInt(sliceHex(terms, word * WORD, word * WORD + 12)) === 0n,
  );
}

/**
 * The `QuestVoteEnforcer` terms of link `index`, when its caveats are the set
 * the app signs: at the root, a manager link with one caveat and 128-byte
 * terms (ADR 0033); below it, 160-byte terms with no manager (ADR 0039),
 * optionally followed by `TimestampEnforcer` (ADR 0012).
 */
function linkTerms(
  link: Delegation,
  index: number,
  isRoot: boolean,
  config: QuestVoteEnforcerConfig,
): LinkTerms {
  const caveats = { ok: false, fault: { kind: "caveats", index } } as const;
  const [enforcer, expiry, ...rest] = link.caveats;
  if (
    !enforcer ||
    rest.length > 0 ||
    !isAddressEqual(enforcer.enforcer, config.enforcer)
  )
    return caveats;
  if (
    expiry &&
    (isRoot ||
      !isAddressEqual(expiry.enforcer, FRAMEWORK.enforcers.timestamp) ||
      size(expiry.terms) !== 32)
  )
    return caveats;
  const length = size(enforcer.terms);
  if (length !== (isRoot ? MANAGER_TERMS_LENGTH : LINKED_TERMS_LENGTH))
    return caveats;
  if (!hasCanonicalAddresses(enforcer.terms))
    return { ok: false, fault: { kind: "non-canonical-terms", index } };
  const terms = decodeEnforcerTerms(enforcer.terms);
  if (isRoot && terms?.kind === "manager-link") return { ok: true, terms };
  if (
    !isRoot &&
    terms?.kind === "linked" &&
    isAddressEqual(terms.manager, zeroAddress)
  )
    return { ok: true, terms };
  return caveats;
}

/**
 * The chain's shape, from the delegations alone: the leaf names the redeeming
 * DA, each link stands on its parent (authority, delegator = parent's
 * delegate), the root is a manager link on `ROOT_AUTHORITY` whose delegate is
 * the DA it names and whose domain is the collection, and every link carries
 * the Quest caveat set naming one owner.
 */
export function checkManagerChainShape(
  chain: Delegation[],
  { redeemer, config }: { redeemer: Address; config: QuestVoteEnforcerConfig },
): ChainCheck {
  if (chain.length === 0) return fail({ kind: "empty" });
  const anyIndex = chain.findIndex((link) =>
    isAddressEqual(link.delegate, ANY_DELEGATE),
  );
  if (anyIndex >= 0) return fail({ kind: "any-delegate", index: anyIndex });
  if (!isAddressEqual(chain[0].delegate, redeemer))
    return fail({
      kind: "not-the-redeemer",
      delegate: chain[0].delegate,
      redeemer,
    });
  const hashes = chain.map(delegationHash);
  for (let i = 0; i < chain.length - 1; i++) {
    if (chain[i].authority.toLowerCase() !== hashes[i + 1].toLowerCase())
      return fail({ kind: "broken-authority", index: i });
    if (!isAddressEqual(chain[i].delegator, chain[i + 1].delegate))
      return fail({ kind: "broken-link", index: i });
  }
  const rootIndex = chain.length - 1;
  const root = chain[rootIndex];
  if (root.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase())
    return fail({ kind: "not-rooted" });

  const terms: (ManagerLinkTermsOf | LinkedTermsOf)[] = [];
  for (const [index, link] of chain.entries()) {
    const read = linkTerms(link, index, index === rootIndex, config);
    if (!read.ok) return read;
    terms.push(read.terms);
  }
  const rootTerms = terms[rootIndex] as ManagerLinkTermsOf; // linkTerms reads only a manager link at the root
  const owner = getAddress(rootTerms.wallet);
  const mixed = terms.findIndex((t) => !isAddressEqual(t.wallet, owner));
  if (mixed >= 0) return fail({ kind: "mixed-owners", index: mixed });
  if (!isAddressEqual(root.delegate, rootTerms.manager)) {
    return fail({
      kind: "delegate-not-manager",
      delegate: root.delegate,
      manager: rootTerms.manager,
    });
  }
  if (rootTerms.domainId.toLowerCase() !== config.collectionId.toLowerCase()) {
    return fail({ kind: "manager-link-domain", domainId: rootTerms.domainId });
  }
  const delegation = chain[rootIndex - 1];
  if (
    delegation &&
    (isAddressEqual(delegation.delegate, root.delegate) ||
      isAddressEqual(delegation.delegate, owner))
  ) {
    return fail({ kind: "self-delegation" });
  }
  return { ok: true, owner, hashes };
}

/** The delegate link a delegation or relay names (ADR 0039), or null when zero or on the manager link. */
function delegateLinkOfLink(link: Delegation): Hex | null {
  const terms = decodeEnforcerTerms(link.caveats[0].terms);
  return terms?.kind === "linked" && terms.delegateLink !== zeroHash
    ? terms.delegateLink
    : null;
}

/**
 * The full check of a chain before redeeming it: shape; the manager link
 * comes from the voting account of the wallet its terms name, as the enforcer
 * recomputes it (with the shape, exactly what `delegateLinkOf` accepts);
 * every signature; no link disabled on the DelegationAccount; and no
 * delegate link a link names disabled (ADR 0039).
 */
export async function verifyManagerChain(
  client: Pick<PublicClient, "getCode" | "readContract">,
  chain: Delegation[],
  { redeemer, config }: { redeemer: Address; config: QuestVoteEnforcerConfig },
): Promise<ChainCheck> {
  const shape = checkManagerChainShape(chain, { redeemer, config });
  if (!shape.ok) return shape;

  const root = chain[chain.length - 1];
  const expected = (await deriveVotingAccount(config.chainId, shape.owner))
    .address;
  if (!isAddressEqual(root.delegator, expected))
    return fail({
      kind: "root-not-voting-account",
      delegator: root.delegator,
      expected,
    });

  const delegateLinks = chain.map(delegateLinkOfLink);
  // signatures, revocations and delegate links read together: one round trip for the whole chain
  const [signatures, live, delegateLive] = await Promise.all([
    Promise.all(
      chain.map((link) => checkSignature(client, link, config.chainId)),
    ),
    Promise.all(shape.hashes.map((hash) => isManagerLinkLive(client, hash))),
    Promise.all(
      delegateLinks.map(async (hash) =>
        hash ? isManagerLinkLive(client, hash) : true,
      ),
    ),
  ]);
  const badSignature = signatures.indexOf(false);
  if (badSignature >= 0)
    return fail({ kind: "bad-signature", index: badSignature });
  // the DelegationManager refuses a disabled link before any caveat runs
  const disabledIndex = live.indexOf(false);
  if (disabledIndex >= 0)
    return fail({
      kind: "disabled",
      index: disabledIndex,
      hash: shape.hashes[disabledIndex],
    });
  const deadIndex = delegateLive.indexOf(false);
  const delegateLink = delegateLinks[deadIndex];
  if (deadIndex >= 0 && delegateLink)
    return fail({
      kind: "delegate-link-disabled",
      index: deadIndex,
      delegateLink,
    });
  return shape;
}
