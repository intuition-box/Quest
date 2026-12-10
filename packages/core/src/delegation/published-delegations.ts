import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import {
  getAddress,
  isAddress,
  isHex,
  parseAbi,
  size,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import type { GraphqlRequest } from "../quests/schedule";
import type { ManagerLinkReader } from "./active-manager";
import {
  verifyChain,
  verifyManagerChain,
  type ChainFault,
} from "./chain-verification";
import type { DelegationEdge } from "./cycles";
import { delegationTerms, expiryOf } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  checkManagerPublication,
  decodeManagerPublication,
  decodePublication,
  type ManagerPublication,
  type ManagerPublicationFault,
  type PublicationKind,
  type Publication,
} from "./publication";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import type { SignedDelegation } from "./signing";

/**
 * Discovery of the delegations and relays published on the graph
 * (spec/plan/quest-delegation.md "Delegations", ADRs 0004, 0014): the chains
 * a wallet can carry, what a wallet published, and the edges the cycle
 * warning walks. Nothing published is trusted before `verifyChain` (wallet
 * model) or `verifyManagerChain` (chains through the delegation manager).
 */

/** What every read here needs: the indexer, chain reads, the chain's enforcer and the predicate. */
export type PublishedContext = {
  gql: GraphqlRequest;
  client: Pick<PublicClient, "getCode" | "readContract">;
  config: QuestVoteEnforcerConfig;
  /** The `delegates to` predicate's term_id (`resolveDelegatesTo`). */
  predicateId: Hex;
  /**
   * The Quest publisher's wallet (ADR 0027): what it published counts like a
   * signer's own publication, while it holds a position on the triple.
   */
  publisher?: Address | null;
  /**
   * The `has delegation manager` predicate's term_id (the manifest's
   * `predicates.hasDelegationManagerId`): manager links are published as
   * `(wallet, has delegation manager, L)` (ADR 0053). Without it no manager
   * link is read, so no chain through the delegation manager rebuilds.
   */
  managerPredicateId?: Hex | null;
};

export type PublicationFault =
  /** The indexer has no parsable payload for the delegation atom (yet). */
  | { kind: "unreadable" }
  | { kind: "other-chain"; chainId: number }
  /** The payload's delegate is not the account the triple points at. */
  | { kind: "delegate-mismatch"; delegate: Address }
  /** Someone other than the signing wallet or the Quest publisher published it. */
  | {
      kind: "not-published-by-signer";
      publisher: Address;
      signer: Address | null;
    }
  /** The Quest publisher published it, then withdrew its position: it no longer stands behind it (ADR 0027). */
  | { kind: "withdrawn" }
  /** A relay whose parent is not published. */
  | { kind: "parent-missing" }
  | { kind: "chain"; fault: ChainFault };

type Published = {
  tripleId: Hex;
  publishedAt: string;
  delegate: Address | null;
};

export type PublishedDelegation =
  | (Published & {
      usable: true;
      delegate: Address;
      owner: Address;
      /** Leaf to root, as `redeemDelegations` takes it. */
      chain: SignedDelegation[];
    })
  | (Published & { usable: false; fault: PublicationFault });

/**
 * Rows per indexer page. Every read pages to the end: publishing is open, so
 * a bound would let newer junk triples push real publications out (PR #21
 * review, finding 3). Each junk row costs its creator a triple on chain.
 */
const PAGE_SIZE = 250;
/** Links walked up from a relay before giving up on its parent. */
const MAX_CHAIN_LENGTH = 8;

const PUBLISHED_DELEGATIONS = /* GraphQL */ `
  query QuestDelegations(
    $where: triples_bool_exp!
    $limit: Int!
    $offset: Int!
    $publisher: String!
  ) {
    triples(
      where: $where
      order_by: [{ created_at: desc }, { term_id: asc }]
      limit: $limit
      offset: $offset
    ) {
      term_id
      created_at
      creator_id
      positions(
        where: { account_id: { _eq: $publisher }, shares: { _gt: "0" } }
        limit: 1
      ) {
        shares
      }
      subject {
        value {
          thing {
            description
          }
        }
      }
      object {
        data
      }
    }
  }
`;

const rowsSchema = z.object({
  triples: z.array(
    z.object({
      term_id: z
        .string()
        .refine((v) => isHex(v) && size(v) === 32, "not a term id"),
      created_at: z.string(),
      creator_id: z
        .string()
        .refine((v) => isAddress(v, { strict: false }), "not an address"),
      positions: z.array(z.object({ shares: z.string() })).default([]),
      subject: z
        .object({
          value: z
            .object({
              thing: z
                .object({ description: z.string().nullable() })
                .nullable(),
            })
            .nullable(),
        })
        .nullable(),
      object: z.object({ data: z.string().nullable() }).nullable(),
    }),
  ),
});

type Row = Published & {
  publisher: Address;
  /** The Quest publisher holds a position on the triple. */
  publisherHolds: boolean;
  publication: Publication | null;
  /** The pinned payload, for the version-2 readers. */
  description: string | null;
};

/** Stands in for "no Quest publisher" in the query: no position is ever held by it. */
const NO_PUBLISHER = "0x0000000000000000000000000000000000000000";

/**
 * Every row a query matches, page after page until a short one, each row
 * once: `parse` validates a page and returns its rows with their term ids.
 */
async function readAllPages<T extends { term_id: string }>(
  gql: GraphqlRequest,
  query: string,
  variables: Record<string, unknown>,
  parse: (data: unknown) => T[],
): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = parse(
      await gql(query, { ...variables, limit: PAGE_SIZE, offset }),
    );
    // a row published while paging shifts the rest by one: the term id keeps each once
    for (const t of page) if (!rows.has(t.term_id)) rows.set(t.term_id, t);
    if (page.length < PAGE_SIZE) return [...rows.values()];
  }
}

async function readRows(
  ctx: PublishedContext,
  filter: Record<string, unknown>,
): Promise<Row[]> {
  const where = { predicate_id: { _eq: ctx.predicateId }, ...filter };
  const publisher = ctx.publisher ? getAddress(ctx.publisher) : NO_PUBLISHER;
  const triples = await readAllPages(
    ctx.gql,
    PUBLISHED_DELEGATIONS,
    { where, publisher },
    (data) => rowsSchema.parse(data).triples,
  );
  return triples.map((t) => {
    const data = t.object?.data;
    return {
      tripleId: t.term_id as Hex, // refined to a 32-byte hex by the schema
      publishedAt: t.created_at,
      publisher: getAddress(t.creator_id),
      publisherHolds: t.positions.length > 0,
      delegate:
        data && isAddress(data, { strict: false }) ? getAddress(data) : null,
      publication: decodePublication(t.subject?.value?.thing?.description),
      description: t.subject?.value?.thing?.description ?? null,
    };
  });
}

/** Account atom ids already asked for, per read context: `calculateAtomId` is a pure function of the vault and the data. */
const atomIdsByContext = new WeakMap<
  PublishedContext,
  Map<Address, Promise<Hex>>
>();

/**
 * The account atom's term_id: its data is the checksummed address, as the
 * app's membership claims use. Read once per wallet and read context, since
 * every chain rebuilt asks again for the same carriers.
 */
function accountAtomId(ctx: PublishedContext, wallet: Address): Promise<Hex> {
  const atomIds = atomIdsByContext.get(ctx) ?? new Map<Address, Promise<Hex>>();
  atomIdsByContext.set(ctx, atomIds);
  const key = getAddress(wallet);
  const known = atomIds.get(key);
  if (known) return known;
  const read = ctx.client.readContract({
    address: ctx.config.multivault,
    abi: multivaultV2Abi,
    functionName: "calculateAtomId",
    args: [stringToHex(getAddress(wallet))],
  });
  atomIds.set(key, read);
  // a failed read is asked again next time
  read.catch(() => atomIds.delete(key));
  return read;
}

const isRelay = (delegation: Delegation) =>
  delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase();

/** The wallet whose signature a publication carries: the owner its terms name for a delegation, the delegator for a relay. */
function signerOf(
  ctx: PublishedContext,
  delegation: Delegation,
): Address | null {
  if (isRelay(delegation)) return getAddress(delegation.delegator);
  const wallet = delegationTerms(delegation, ctx.config)?.wallet;
  return wallet ? getAddress(wallet) : null;
}

const isPublisher = (ctx: PublishedContext, wallet: Address) =>
  !!ctx.publisher && getAddress(ctx.publisher) === wallet;

/**
 * The first fault a row shows from its payload and publisher alone, before
 * any chain read. A row counts when its signer published it, or when the
 * Quest publisher did and still holds a position on it (ADR 0027).
 */
function rowFault(ctx: PublishedContext, row: Row): PublicationFault | null {
  const { publication } = row;
  if (!publication) return { kind: "unreadable" };
  if (publication.chainId !== ctx.config.chainId)
    return { kind: "other-chain", chainId: publication.chainId };
  const { delegation } = publication;
  if (!row.delegate || getAddress(delegation.delegate) !== row.delegate) {
    return {
      kind: "delegate-mismatch",
      delegate: getAddress(delegation.delegate),
    };
  }
  const signer = signerOf(ctx, delegation);
  if (signer && signer === row.publisher) return null;
  if (isPublisher(ctx, row.publisher))
    return row.publisherHolds ? null : { kind: "withdrawn" };
  return { kind: "not-published-by-signer", publisher: row.publisher, signer };
}

/** The chain of a relay, leaf to root, from its ancestors' publications; null when a parent is missing. */
async function chainOf(
  ctx: PublishedContext,
  leaf: Publication,
): Promise<SignedDelegation[] | null> {
  const chain = [leaf.delegation];
  let link = leaf;
  while (isRelay(link.delegation)) {
    if (chain.length >= MAX_CHAIN_LENGTH) return null;
    const authority = link.delegation.authority.toLowerCase();
    const candidates = await readRows(ctx, {
      object_id: { _eq: await accountAtomId(ctx, link.delegation.delegator) },
    });
    const parent = candidates.find(
      (r) =>
        !rowFault(ctx, r) &&
        r.publication?.delegation.hash.toLowerCase() === authority,
    )?.publication;
    if (!parent) return null;
    chain.push(parent.delegation);
    link = parent;
  }
  return chain;
}

export type PublicationCheck =
  | { ok: true; owner: Address; chain: SignedDelegation[] }
  | { ok: false; fault: PublicationFault };

/**
 * A publication's chain, rebuilt from its published parents and verified on
 * chain: what a row needs once its own faults pass, and what the Quest
 * publisher checks before it publishes anything (ADR 0027).
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `checkPublicationThroughManager`.
 */
export async function checkPublication(
  ctx: PublishedContext,
  publication: Publication,
): Promise<PublicationCheck> {
  if (publication.chainId !== ctx.config.chainId)
    return {
      ok: false,
      fault: { kind: "other-chain", chainId: publication.chainId },
    };
  const chain = await chainOf(ctx, publication);
  if (!chain) return { ok: false, fault: { kind: "parent-missing" } };
  const verdict = await verifyChain(ctx.client, chain, {
    redeemer: publication.delegation.delegate,
    config: ctx.config,
  });
  if (!verdict.ok)
    return { ok: false, fault: { kind: "chain", fault: verdict.fault } };
  return { ok: true, owner: verdict.owner, chain };
}

/**
 * The wallet whose signature a publication carries (ADR 0014): the owner for a delegation, the carrier for a relay.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `ManagerPublication.from`.
 */
export function publicationSigner(
  ctx: Pick<PublishedContext, "config">,
  publication: Publication,
): Address | null {
  return signerOf(ctx as PublishedContext, publication.delegation);
}

/** A row's verdict: its own faults, then its chain rebuilt and verified on chain. */
async function assess(
  ctx: PublishedContext,
  row: Row,
): Promise<PublishedDelegation> {
  const base: Published = {
    tripleId: row.tripleId,
    publishedAt: row.publishedAt,
    delegate: row.delegate,
  };
  const fault = rowFault(ctx, row);
  if (fault || !row.publication)
    return { ...base, usable: false, fault: fault ?? { kind: "unreadable" } };
  const check = await checkPublication(ctx, row.publication);
  if (!check.ok) return { ...base, usable: false, fault: check.fault };
  return {
    ...base,
    usable: true,
    delegate: getAddress(row.publication.delegation.delegate),
    owner: check.owner,
    chain: check.chain,
  };
}

/**
 * The chains `wallet` can carry: every publication to its account, each
 * verified, relays with their chain rebuilt; unusable ones come back with
 * their fault. Newest first.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `findCarriedThroughManager`.
 */
export async function findCarried(
  ctx: PublishedContext,
  wallet: Address,
): Promise<PublishedDelegation[]> {
  const rows = await readRows(ctx, {
    object_id: { _eq: await accountAtomId(ctx, wallet) },
  });
  return Promise.all(rows.map((r) => assess(ctx, r)));
}

/**
 * What `wallet` signed, delegations and relays, newest first: "whom I
 * delegate to". Its own publications, and the Quest publisher's that carry
 * its address (ADR 0027): a delegation's terms name the owner's wallet, a
 * relay's delegator is the carrier's. Rows another wallet signed are left out.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `listPublishedThroughManager`.
 */
export async function listPublishedBy(
  ctx: PublishedContext,
  wallet: Address,
): Promise<PublishedDelegation[]> {
  const signer = getAddress(wallet);
  const byPublisher = ctx.publisher
    ? [
        {
          creator_id: { _eq: getAddress(ctx.publisher) },
          // the address, without 0x and in any case, appears in the terms or as the delegator
          subject: {
            value: {
              thing: { description: { _ilike: `%${signer.slice(2)}%` } },
            },
          },
        },
      ]
    : [];
  const rows = await readRows(ctx, {
    _or: [{ creator_id: { _eq: signer } }, ...byPublisher],
  });
  const own = rows.filter(
    (r) => r.publication && signerOf(ctx, r.publication.delegation) === signer,
  );
  return Promise.all(own.map((r) => assess(ctx, r)));
}

/** One live publication: who hands a voice on, to whom, whose voice it is and within what limits. */
export type DelegationLink = {
  /** The wallet that hands the voice on: the owner of a delegation, the carrier of a relay. */
  from: Address;
  to: Address;
  kind: "delegation" | "relay";
  /** The wallet whose voice it is, as the link's terms name it; null when the terms do not decode. */
  owner: Address | null;
  /** The collection (every quest) or one quest's atom. */
  domainId: Hex | null;
  /** The most TRUST, in wei, one vote through it deposits on a quest. */
  capPerQuest: bigint | null;
  /** Unix seconds; null without an expiry. */
  expiresAt: bigint | null;
  publishedAt: string;
};

/**
 * Every live publication, newest first: readable, for this chain, published
 * by its signer or the Quest publisher (ADR 0027) and not disabled. Signatures
 * are not checked here: this says who points at whom, it does not carry a
 * vote. Reads every publication, page by page.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `delegationLinksThroughManager`.
 */
export async function delegationLinks(
  ctx: PublishedContext,
): Promise<DelegationLink[]> {
  const rows = (await readRows(ctx, {})).flatMap((r) => {
    const signer = r.publication && signerOf(ctx, r.publication.delegation);
    return !rowFault(ctx, r) && r.publication && signer
      ? [{ ...r, signer, delegation: r.publication.delegation }]
      : [];
  });
  const disabled = await Promise.all(
    rows.map((r) =>
      ctx.client.readContract({
        address: FRAMEWORK.delegationManager,
        abi: disabledAbi,
        functionName: "disabledDelegations",
        args: [r.delegation.hash],
      }),
    ),
  );
  return rows
    .filter((_, i) => !disabled[i])
    .map((r) => {
      const terms = delegationTerms(r.delegation, ctx.config);
      return {
        from: r.signer,
        to: getAddress(r.delegation.delegate),
        kind: isRelay(r.delegation)
          ? ("relay" as const)
          : ("delegation" as const),
        owner: terms ? getAddress(terms.wallet) : null,
        domainId: terms?.domainId ?? null,
        capPerQuest: terms?.capPerQuest ?? null,
        expiresAt: expiryOf(r.delegation),
        publishedAt: r.publishedAt,
      };
    });
}

const disabledAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/**
 * The graph the cycle warning walks (ADR 0004): one edge per live
 * publication (`delegationLinks`), from the wallet that hands the voice on
 * (the owner of a delegation, the carrier of a relay) to the delegate.
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `delegationEdgesThroughManager`.
 */
export async function delegationEdges(
  ctx: PublishedContext,
): Promise<DelegationEdge[]> {
  return (await delegationLinks(ctx)).map(({ from, to }) => ({ from, to }));
}

/*
 * Readers of chains through the delegation manager (spec/plan/delegation-manager.md
 * "Reading and attribution", "Ontology"; ADRs 0041, 0047): version-2 payloads
 * only, every triple naming a wallet, every result keyed by wallet.
 */

export type ManagerPublishedFault =
  | PublicationFault
  /** The payload says what the signed delegation is not (`checkManagerPublication`). */
  | { kind: "publication"; fault: ManagerPublicationFault };

export type ManagerPublishedDelegation =
  | (Published & {
      usable: true;
      kind: Exclude<PublicationKind, "manager-link">;
      /** The wallet that hands the voice on: the owner of a delegation, the carrier of a relay. */
      from: Address;
      /** The delegate's wallet, the triple's object. */
      delegate: Address;
      /** The delegate's DM the delegation names: the redeemer. */
      delegateManager: Address;
      owner: Address;
      /** Leaf to root, the owner's manager link last, as `redeemDelegations` takes it. */
      chain: SignedDelegation[];
      /** Every wallet of the chain, root to leaf: the owner, then each link's delegate. */
      wallets: Address[];
    })
  | (Published & { usable: false; fault: ManagerPublishedFault });

type ManagerRow = Row & { managerPublication: ManagerPublication | null };

async function readManagerRows(
  ctx: PublishedContext,
  filter: Record<string, unknown>,
): Promise<ManagerRow[]> {
  const rows = await readRows(ctx, filter);
  return rows.map((r) => ({
    ...r,
    managerPublication: decodeManagerPublication(r.description),
  }));
}

/**
 * A version-2 row's first fault from its payload and publisher alone: readable
 * (a version-1 payload is not, ADR 0047), for this chain, naming the triple's
 * wallet as `to`, published by `from` or by the Quest publisher holding a
 * position (ADR 0027).
 */
function managerRowFault(
  ctx: PublishedContext,
  row: ManagerRow,
): PublicationFault | null {
  const publication = row.managerPublication;
  if (!publication) return { kind: "unreadable" };
  if (publication.chainId !== ctx.config.chainId)
    return { kind: "other-chain", chainId: publication.chainId };
  if (!row.delegate || publication.to !== row.delegate)
    return { kind: "delegate-mismatch", delegate: publication.to };
  if (publication.from === row.publisher) return null;
  if (isPublisher(ctx, row.publisher))
    return row.publisherHolds ? null : { kind: "withdrawn" };
  return {
    kind: "not-published-by-signer",
    publisher: row.publisher,
    signer: publication.from,
  };
}

/** A row's publication once it passes its row faults and `checkManagerPublication`, else null. */
async function trustedPublication(
  ctx: PublishedContext,
  row: ManagerRow,
): Promise<ManagerPublication | null> {
  if (managerRowFault(ctx, row) || !row.managerPublication) return null;
  const check = await checkManagerPublication(
    ctx.client,
    ctx.config,
    row.managerPublication,
  );
  return check.ok ? row.managerPublication : null;
}

/**
 * The chain of a delegation or relay, leaf to root, from its parents'
 * publications: a relay stands on a delegation or relay published to its
 * carrier's wallet, a delegation on the manager link its owner published.
 * Null when a parent is missing.
 */
async function managerChainOf(
  ctx: PublishedContext,
  leaf: ManagerPublication,
): Promise<{ chain: SignedDelegation[]; wallets: Address[] } | null> {
  const chain = [leaf.delegation];
  const delegates = [leaf.to];
  let link = leaf;
  while (link.kind !== "manager-link") {
    if (chain.length >= MAX_CHAIN_LENGTH) return null;
    const authority = link.delegation.authority.toLowerCase();
    const isParent = (p: ManagerPublication | null) =>
      !!p && p.delegation.hash.toLowerCase() === authority;
    let parent: ManagerPublication | null = null;
    if (link.kind === "delegation") {
      // a delegation stands on its owner's manager link, published under has delegation manager (ADR 0053)
      parent =
        (await managerLinksPublished(ctx, link.from)).find(isParent) ?? null;
    } else {
      const candidates = (
        await readManagerRows(ctx, {
          object_id: { _eq: await accountAtomId(ctx, link.from) },
        })
      ).filter(
        (r) =>
          r.managerPublication?.kind !== "manager-link" &&
          isParent(r.managerPublication),
      );
      for (const candidate of candidates) {
        parent = await trustedPublication(ctx, candidate);
        if (parent) break;
      }
    }
    if (!parent) return null;
    chain.push(parent.delegation);
    if (parent.kind !== "manager-link") delegates.push(parent.to);
    link = parent;
  }
  // root to leaf: the owner (the manager link's wallet), then each link's delegate
  return { chain, wallets: [link.from, ...delegates.reverse()] };
}

export type ManagerPublicationVerdict =
  | { ok: true; owner: Address; chain: SignedDelegation[]; wallets: Address[] }
  | { ok: false; fault: ManagerPublishedFault };

/**
 * A delegation's or relay's publication checked (`checkManagerPublication`),
 * its chain rebuilt from its published parents and verified on chain: what a
 * row needs once its own faults pass, and what the Quest publisher checks
 * before it publishes (ADR 0027).
 */
export async function checkPublicationThroughManager(
  ctx: PublishedContext,
  publication: ManagerPublication,
): Promise<ManagerPublicationVerdict> {
  const check = await checkManagerPublication(
    ctx.client,
    ctx.config,
    publication,
  );
  if (!check.ok)
    return { ok: false, fault: { kind: "publication", fault: check.fault } };
  const rebuilt = await managerChainOf(ctx, publication);
  if (!rebuilt) return { ok: false, fault: { kind: "parent-missing" } };
  const verdict = await verifyManagerChain(ctx.client, rebuilt.chain, {
    redeemer: publication.delegation.delegate,
    config: ctx.config,
  });
  if (!verdict.ok)
    return { ok: false, fault: { kind: "chain", fault: verdict.fault } };
  return { ok: true, owner: verdict.owner, ...rebuilt };
}

async function assessThroughManager(
  ctx: PublishedContext,
  row: ManagerRow,
): Promise<ManagerPublishedDelegation> {
  const base: Published = {
    tripleId: row.tripleId,
    publishedAt: row.publishedAt,
    delegate: row.delegate,
  };
  const fault = managerRowFault(ctx, row);
  const publication = row.managerPublication;
  if (fault || !publication)
    return { ...base, usable: false, fault: fault ?? { kind: "unreadable" } };
  const verdict = await checkPublicationThroughManager(ctx, publication);
  if (!verdict.ok) return { ...base, usable: false, fault: verdict.fault };
  return {
    ...base,
    usable: true,
    // a manager link never reaches here: callers leave them out
    kind: publication.kind === "relay" ? "relay" : "delegation",
    from: publication.from,
    delegate: publication.to,
    delegateManager: getAddress(publication.delegation.delegate),
    owner: verdict.owner,
    chain: verdict.chain,
    wallets: verdict.wallets,
  };
}

const isManagerLinkRow = (r: ManagerRow) =>
  r.managerPublication?.kind === "manager-link";

/**
 * The voices `wallet` carries: every delegation and relay published to its
 * wallet, each checked and its chain rebuilt and verified; unusable ones come
 * back with their fault, the wallet's own manager links are left out. Newest first.
 */
export async function findCarriedThroughManager(
  ctx: PublishedContext,
  wallet: Address,
): Promise<ManagerPublishedDelegation[]> {
  const rows = await readManagerRows(ctx, {
    object_id: { _eq: await accountAtomId(ctx, wallet) },
  });
  return Promise.all(
    rows
      .filter((r) => !isManagerLinkRow(r))
      .map((r) => assessThroughManager(ctx, r)),
  );
}

/**
 * What `wallet` signed, delegations and relays, newest first: its own
 * publications and the Quest publisher's whose payload names it as `from`
 * (ADR 0027). Manager links are not listed: they are not a voice handed on.
 */
export async function listPublishedThroughManager(
  ctx: PublishedContext,
  wallet: Address,
): Promise<ManagerPublishedDelegation[]> {
  const signer = getAddress(wallet);
  const byPublisher = ctx.publisher
    ? [
        {
          creator_id: { _eq: getAddress(ctx.publisher) },
          // the address, without 0x and in any case, appears as `from`
          subject: {
            value: {
              thing: { description: { _ilike: `%${signer.slice(2)}%` } },
            },
          },
        },
      ]
    : [];
  const rows = await readManagerRows(ctx, {
    _or: [{ creator_id: { _eq: signer } }, ...byPublisher],
  });
  const own = rows.filter(
    (r) => r.managerPublication?.from === signer && !isManagerLinkRow(r),
  );
  return Promise.all(own.map((r) => assessThroughManager(ctx, r)));
}

/**
 * Every live delegation and relay, wallet to wallet, newest first: readable,
 * for this chain, published by its signer or the Quest publisher, passing
 * `checkManagerPublication` (the delegate a DM of the named wallet, the
 * delegator DM's signature) and not disabled. Chains are not rebuilt: this
 * says who points at whom, it does not carry a vote. Reads every publication, page by page.
 */
export async function delegationLinksThroughManager(
  ctx: PublishedContext,
): Promise<DelegationLink[]> {
  const rows = (await readManagerRows(ctx, {})).filter(
    (r) => !isManagerLinkRow(r),
  );
  const trusted = (
    await Promise.all(
      rows.map(async (r) => ({
        row: r,
        publication: await trustedPublication(ctx, r),
      })),
    )
  ).flatMap(({ row, publication }) =>
    publication ? [{ row, publication }] : [],
  );
  const disabled = await Promise.all(
    trusted.map(({ publication }) =>
      ctx.client.readContract({
        address: FRAMEWORK.delegationManager,
        abi: disabledAbi,
        functionName: "disabledDelegations",
        args: [publication.delegation.hash],
      }),
    ),
  );
  return trusted
    .filter((_, i) => !disabled[i])
    .map(({ row, publication }) => {
      const terms = delegationTerms(publication.delegation, ctx.config);
      return {
        from: publication.from,
        to: publication.to,
        kind:
          publication.kind === "relay"
            ? ("relay" as const)
            : ("delegation" as const),
        owner: terms ? getAddress(terms.wallet) : null,
        domainId: terms?.domainId ?? null,
        capPerQuest: terms?.capPerQuest ?? null,
        expiresAt: expiryOf(publication.delegation),
        publishedAt: row.publishedAt,
      };
    });
}

/** The graph the cycle warning walks (ADR 0004), wallet to wallet: one edge per live link (`delegationLinksThroughManager`). */
export async function delegationEdgesThroughManager(
  ctx: PublishedContext,
): Promise<DelegationEdge[]> {
  return (await delegationLinksThroughManager(ctx)).map(({ from, to }) => ({
    from,
    to,
  }));
}

const MANAGER_LINKS = /* GraphQL */ `
  query QuestManagerLinks(
    $where: triples_bool_exp!
    $limit: Int!
    $offset: Int!
    $publisher: String!
  ) {
    triples(
      where: $where
      order_by: [{ created_at: desc }, { term_id: asc }]
      limit: $limit
      offset: $offset
    ) {
      term_id
      created_at
      creator_id
      positions(
        where: { account_id: { _eq: $publisher }, shares: { _gt: "0" } }
        limit: 1
      ) {
        shares
      }
      object {
        value {
          thing {
            description
          }
        }
      }
    }
  }
`;

const managerLinkRowsSchema = z.object({
  triples: z.array(
    z.object({
      term_id: z.string(),
      creator_id: z
        .string()
        .refine((v) => isAddress(v, { strict: false }), "not an address"),
      positions: z.array(z.object({ shares: z.string() })).default([]),
      object: z
        .object({
          value: z
            .object({
              thing: z
                .object({ description: z.string().nullable() })
                .nullable(),
            })
            .nullable(),
        })
        .nullable(),
    }),
  ),
});

/**
 * The manager links published for `wallet`, newest first: the objects of its
 * `(wallet, has delegation manager, L)` triples (ADR 0053) whose payload is a
 * manager link signed by that wallet, published by it or by the Quest
 * publisher holding a position (ADR 0027), and passing
 * `checkManagerPublication`. None without the predicate's term_id.
 */
async function managerLinksPublished(
  ctx: PublishedContext,
  wallet: Address,
): Promise<ManagerPublication[]> {
  if (!ctx.managerPredicateId) return [];
  const owner = getAddress(wallet);
  const where = {
    predicate_id: { _eq: ctx.managerPredicateId },
    subject_id: { _eq: await accountAtomId(ctx, owner) },
  };
  const publisher = ctx.publisher ? getAddress(ctx.publisher) : NO_PUBLISHER;
  const triples = await readAllPages(
    ctx.gql,
    MANAGER_LINKS,
    { where, publisher },
    (data) => managerLinkRowsSchema.parse(data).triples,
  );
  const candidates = triples.flatMap((t) => {
    const p = decodeManagerPublication(t.object?.value?.thing?.description);
    if (
      p?.kind !== "manager-link" ||
      p.from !== owner ||
      p.chainId !== ctx.config.chainId
    )
      return [];
    const creator = getAddress(t.creator_id);
    const stands =
      creator === owner ||
      (isPublisher(ctx, creator) && t.positions.length > 0);
    return stands ? [p] : [];
  });
  const checked = await Promise.all(
    candidates.map((p) => checkManagerPublication(ctx.client, ctx.config, p)),
  );
  return candidates.filter((_, i) => checked[i].ok);
}

/**
 * The `ManagerLinkReader` `activeManager` takes (ADR 0036): the manager links
 * published for a wallet under `has delegation manager` (ADR 0053), each
 * naming one of its DMs. `activeManager` checks the wallet's signature and
 * that the link is live.
 */
export function managerLinkReader(ctx: PublishedContext): ManagerLinkReader {
  return {
    async managerLinksOf(wallet) {
      return (await managerLinksPublished(ctx, wallet)).map(
        (p) => p.delegation,
      );
    },
  };
}

/** A delegation or relay `wallet` published, read whatever its signature's standing now. */
export type SignedPublication = {
  publication: ManagerPublication;
  tripleId: Hex;
  publishedAt: string;
};

/**
 * What `wallet` published, delegations and relays, newest first, without
 * checking the signatures: after a lost or copied key the delegator DM no
 * longer accepts them, so `listPublishedThroughManager` reports them as
 * faults and drops their contents. The recovery lists these for the user to
 * tick (ADR 0057) and `planResign` checks each on chain. Only rows whose
 * payload names `wallet` as `from` and that it or the Quest publisher
 * published are kept (ADR 0027).
 */
export async function listSignedByThroughManager(
  ctx: PublishedContext,
  wallet: Address,
): Promise<SignedPublication[]> {
  const signer = getAddress(wallet);
  const byPublisher = ctx.publisher
    ? [
        {
          creator_id: { _eq: getAddress(ctx.publisher) },
          subject: {
            value: {
              thing: { description: { _ilike: `%${signer.slice(2)}%` } },
            },
          },
        },
      ]
    : [];
  const rows = await readManagerRows(ctx, {
    _or: [{ creator_id: { _eq: signer } }, ...byPublisher],
  });
  return rows.flatMap((r) => {
    const p = r.managerPublication;
    if (
      !p ||
      p.kind === "manager-link" ||
      p.from !== signer ||
      p.chainId !== ctx.config.chainId
    )
      return [];
    if (r.publisher !== signer && !isPublisher(ctx, r.publisher)) return [];
    return [
      { publication: p, tripleId: r.tripleId, publishedAt: r.publishedAt },
    ];
  });
}
