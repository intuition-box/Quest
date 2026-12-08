import { ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getAddress, isAddress, isHex, parseAbi, size, stringToHex, type Address, type Hex, type PublicClient } from 'viem'
import { z } from 'zod'

import { multivaultV2Abi } from '../intuition/abi'
import type { GraphqlRequest } from '../quest/schedule'
import { verifyChain, verifyManagerLink, type ChainFault } from './chain-verification'
import type { DelegationEdge } from './cycles'
import { managerOf } from './delegation-manager'
import { FRAMEWORK } from './framework'
import { decodePublication, type Publication } from './publication'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import type { SignedDelegation } from './signing'
import { deriveVotingAccount } from './voting-account'

/**
 * Discovery of the delegations and relays published on the graph
 * (spec/plan/quest-delegation.md "Delegations", ADRs 0004, 0014): the chains
 * a wallet can carry, what a wallet published, and the edges the cycle
 * warning walks. Nothing published is trusted before `verifyChain`.
 */

/** What every read here needs: the indexer, chain reads, the chain's enforcer and the predicate. */
export type PublishedContext = {
  gql: GraphqlRequest
  client: Pick<PublicClient, 'getCode' | 'readContract'>
  config: QuestVoteEnforcerConfig
  /** The `delegates to` predicate's term_id (`resolveDelegatesTo`). */
  predicateId: Hex
  /**
   * The Quest publisher's wallet (ADR 0027): what it published counts like a
   * signer's own publication, while it holds a position on the triple.
   */
  publisher?: Address | null
}

export type PublicationFault =
  /** The indexer has no parsable payload for the delegation atom (yet). */
  | { kind: 'unreadable' }
  | { kind: 'other-chain'; chainId: number }
  /** The payload's delegate is not the account the triple points at. */
  | { kind: 'delegate-mismatch'; delegate: Address }
  /** The delegator is not the account of the wallet the payload names. */
  | { kind: 'delegator-mismatch'; delegator: Address }
  /** Someone other than the signing wallet or the Quest publisher published it. */
  | { kind: 'not-published-by-signer'; publisher: Address; signer: Address | null }
  /** The Quest publisher published it, then withdrew its position: it no longer stands behind it (ADR 0027). */
  | { kind: 'withdrawn' }
  /** A relay whose parent is not published. */
  | { kind: 'parent-missing' }
  | { kind: 'chain'; fault: ChainFault }

/** `delegate`: the wallet the claim points at. */
type Published = { tripleId: Hex; publishedAt: string; delegate: Address | null }

export type PublishedDelegation =
  | (Published & {
      usable: true
      /** The delegate's wallet: the claim points at it, and the leaf's delegate is its delegation manager. */
      delegate: Address
      owner: Address
      /** Leaf to root, as `redeemDelegations` takes it: the root is the owner's link to its manager. */
      chain: SignedDelegation[]
      /** The owner's link to its own delegation manager, alone: it carries no voice. */
      link: boolean
      /** The wallets the voice goes through, owner first, the delegate's last. */
      wallets: Address[]
    })
  | (Published & { usable: false; fault: PublicationFault })

/** Rows read per query; a wallet with more publications sees the newest only. */
const ROW_LIMIT = 250
/** The whole graph for the cycle warning; documented bound on the scan. */
const GRAPH_LIMIT = 1000
/** Links walked up from a relay before giving up on its parent. */
const MAX_CHAIN_LENGTH = 8

const PUBLISHED_DELEGATIONS = /* GraphQL */ `
  query QuestDelegations($where: triples_bool_exp!, $limit: Int!, $publisher: String!) {
    triples(where: $where, order_by: [{ created_at: desc }, { term_id: asc }], limit: $limit) {
      term_id
      created_at
      creator_id
      positions(where: { account_id: { _eq: $publisher }, shares: { _gt: "0" } }, limit: 1) {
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
`

const rowsSchema = z.object({
  triples: z.array(
    z.object({
      term_id: z.string().refine((v) => isHex(v) && size(v) === 32, 'not a term id'),
      created_at: z.string(),
      creator_id: z.string().refine((v) => isAddress(v, { strict: false }), 'not an address'),
      positions: z.array(z.object({ shares: z.string() })).default([]),
      subject: z
        .object({ value: z.object({ thing: z.object({ description: z.string().nullable() }).nullable() }).nullable() })
        .nullable(),
      object: z.object({ data: z.string().nullable() }).nullable(),
    }),
  ),
})

type Row = Published & {
  publisher: Address
  /** The Quest publisher holds a position on the triple. */
  publisherHolds: boolean
  publication: Publication | null
}

/** Stands in for "no Quest publisher" in the query: no position is ever held by it. */
const NO_PUBLISHER = '0x0000000000000000000000000000000000000000'

async function readRows(ctx: PublishedContext, filter: Record<string, unknown>, limit = ROW_LIMIT): Promise<Row[]> {
  const where = { predicate_id: { _eq: ctx.predicateId }, ...filter }
  const publisher = ctx.publisher ? getAddress(ctx.publisher) : NO_PUBLISHER
  const { triples } = rowsSchema.parse(await ctx.gql(PUBLISHED_DELEGATIONS, { where, limit, publisher }))
  return triples.map((t) => {
    const data = t.object?.data
    return {
      tripleId: t.term_id as Hex, // refined to a 32-byte hex by the schema
      publishedAt: t.created_at,
      publisher: getAddress(t.creator_id),
      publisherHolds: t.positions.length > 0,
      delegate: data && isAddress(data, { strict: false }) ? getAddress(data) : null,
      publication: decodePublication(t.subject?.value?.thing?.description),
    }
  })
}

/** Account atom ids already asked for, per read context: `calculateAtomId` is a pure function of the vault and the data. */
const atomIdsByContext = new WeakMap<PublishedContext, Map<Address, Promise<Hex>>>()

/**
 * The account atom's term_id: its data is the checksummed address, as the
 * app's membership claims use. Read once per wallet and read context, since
 * every chain rebuilt asks again for the same carriers.
 */
function accountAtomId(ctx: PublishedContext, wallet: Address): Promise<Hex> {
  const atomIds = atomIdsByContext.get(ctx) ?? new Map<Address, Promise<Hex>>()
  atomIdsByContext.set(ctx, atomIds)
  const key = getAddress(wallet)
  const known = atomIds.get(key)
  if (known) return known
  const read = ctx.client.readContract({
    address: ctx.config.multivault,
    abi: multivaultV2Abi,
    functionName: 'calculateAtomId',
    args: [stringToHex(getAddress(wallet))],
  })
  atomIds.set(key, read)
  // a failed read is asked again next time
  read.catch(() => atomIds.delete(key))
  return read
}

const isRoot = (delegation: Delegation) => delegation.authority.toLowerCase() === ROOT_AUTHORITY.toLowerCase()

const isPublisher = (ctx: PublishedContext, wallet: Address) => !!ctx.publisher && getAddress(ctx.publisher) === wallet

/**
 * The first fault a row shows from its payload and publisher alone, before
 * any chain read. A row counts when the wallet its payload names as the
 * delegator's published it, or when the Quest publisher did and still holds a
 * position on it (ADR 0027). The claim must point at the wallet the payload
 * names as the delegate's. Whether those wallets really own the delegation's
 * accounts is `accountsFault`'s check.
 */
function rowFault(ctx: PublishedContext, row: Row): PublicationFault | null {
  const { publication } = row
  if (!publication) return { kind: 'unreadable' }
  if (publication.chainId !== ctx.config.chainId) return { kind: 'other-chain', chainId: publication.chainId }
  if (!row.delegate || getAddress(publication.delegateWallet) !== row.delegate) {
    return { kind: 'delegate-mismatch', delegate: getAddress(publication.delegateWallet) }
  }
  const signer = getAddress(publication.delegatorWallet)
  if (signer === row.publisher) return null
  if (isPublisher(ctx, row.publisher)) return row.publisherHolds ? null : { kind: 'withdrawn' }
  return { kind: 'not-published-by-signer', publisher: row.publisher, signer }
}

/**
 * Whether the wallets a publication names own the accounts its delegation
 * names: the delegate is the delegate wallet's delegation manager; the
 * delegator is the delegator wallet's voting account for a manager link, its
 * delegation manager otherwise. Both are derived, never trusted.
 */
export async function accountsFault(ctx: Pick<PublishedContext, 'config'>, publication: Publication): Promise<PublicationFault | null> {
  const { delegation, delegatorWallet, delegateWallet } = publication
  const chainId = ctx.config.chainId
  const [delegate, delegator] = await Promise.all([
    managerOf(chainId, delegateWallet),
    isRoot(delegation) ? deriveVotingAccount(chainId, delegatorWallet).then((a) => a.address) : managerOf(chainId, delegatorWallet),
  ])
  if (getAddress(delegation.delegate) !== delegate) return { kind: 'delegate-mismatch', delegate: getAddress(delegation.delegate) }
  if (getAddress(delegation.delegator) !== delegator) return { kind: 'delegator-mismatch', delegator: getAddress(delegation.delegator) }
  return null
}

/**
 * The chain of a publication, leaf to root, from its ancestors' publications;
 * null when a parent is missing. A parent is published to the wallet that
 * signs its child: the delegator's wallet.
 */
async function chainOf(ctx: PublishedContext, leaf: Publication): Promise<Publication[] | null> {
  const chain = [leaf]
  let link = leaf
  while (!isRoot(link.delegation)) {
    if (chain.length >= MAX_CHAIN_LENGTH) return null
    const authority = link.delegation.authority.toLowerCase()
    const candidates = await readRows(ctx, { object_id: { _eq: await accountAtomId(ctx, link.delegatorWallet) } })
    const parent = candidates.find(
      (r) => !rowFault(ctx, r) && r.publication?.delegation.hash.toLowerCase() === authority,
    )?.publication
    if (!parent || (await accountsFault(ctx, parent))) return null
    chain.push(parent)
    link = parent
  }
  return chain
}

export type PublicationCheck =
  | {
      ok: true
      owner: Address
      chain: SignedDelegation[]
      /** A wallet's link to its own delegation manager: it carries no voice by itself. */
      link: boolean
      /** The wallets the voice goes through, owner first, the delegate's last. */
      wallets: Address[]
    }
  | { ok: false; fault: PublicationFault }

/**
 * A publication's chain, rebuilt from its published parents and verified on
 * chain: what a row needs once its own faults pass, and what the Quest
 * publisher checks before it publishes anything (ADR 0027).
 */
export async function checkPublication(ctx: PublishedContext, publication: Publication): Promise<PublicationCheck> {
  if (publication.chainId !== ctx.config.chainId) return { ok: false, fault: { kind: 'other-chain', chainId: publication.chainId } }
  const accounts = await accountsFault(ctx, publication)
  if (accounts) return { ok: false, fault: accounts }
  if (isRoot(publication.delegation)) {
    const wallet = getAddress(publication.delegatorWallet)
    if (getAddress(publication.delegateWallet) !== wallet) return { ok: false, fault: { kind: 'delegate-mismatch', delegate: getAddress(publication.delegation.delegate) } }
    const verdict = await verifyManagerLink(ctx.client, publication.delegation, { wallet, config: ctx.config })
    if (!verdict.ok) return { ok: false, fault: { kind: 'chain', fault: verdict.fault } }
    return { ok: true, owner: wallet, chain: [publication.delegation], link: true, wallets: [wallet] }
  }
  const publications = await chainOf(ctx, publication)
  if (!publications) return { ok: false, fault: { kind: 'parent-missing' } }
  const chain = publications.map((p) => p.delegation)
  const verdict = await verifyChain(ctx.client, chain, { redeemer: publication.delegation.delegate, config: ctx.config })
  if (!verdict.ok) return { ok: false, fault: { kind: 'chain', fault: verdict.fault } }
  // every link above the root was signed by its delegator's wallet: the owner's first, then each carrier's
  const wallets = [...publications.slice(0, -1).map((p) => getAddress(p.delegatorWallet)).reverse(), getAddress(publication.delegateWallet)]
  return { ok: true, owner: verdict.owner, chain, link: false, wallets }
}

/** The wallet whose signature a publication carries (ADR 0014): the owner for a delegation, the carrier for a relay. */
export function publicationSigner(_ctx: Pick<PublishedContext, 'config'>, publication: Publication): Address | null {
  return getAddress(publication.delegatorWallet)
}

/** A row's verdict: its own faults, then its chain rebuilt and verified on chain. */
async function assess(ctx: PublishedContext, row: Row): Promise<PublishedDelegation> {
  const base: Published = { tripleId: row.tripleId, publishedAt: row.publishedAt, delegate: row.delegate }
  const fault = rowFault(ctx, row)
  if (fault || !row.publication || !row.delegate) return { ...base, usable: false, fault: fault ?? { kind: 'unreadable' } }
  const check = await checkPublication(ctx, row.publication)
  if (!check.ok) return { ...base, usable: false, fault: check.fault }
  return { ...base, usable: true, delegate: row.delegate, owner: check.owner, chain: check.chain, link: check.link, wallets: check.wallets }
}

/**
 * The chains `wallet` can carry: every publication to its account, each
 * verified, relays with their chain rebuilt; unusable ones come back with
 * their fault. Its own link to its delegation manager is among them
 * (`link: true`). Newest first.
 */
export async function findCarried(ctx: PublishedContext, wallet: Address): Promise<PublishedDelegation[]> {
  const rows = await readRows(ctx, { object_id: { _eq: await accountAtomId(ctx, wallet) } })
  return Promise.all(rows.map((r) => assess(ctx, r)))
}

/**
 * What `wallet` signed, its manager link, delegations and relays, newest
 * first: "whom I delegate to". Its own publications, and the Quest
 * publisher's that name it as the delegator's wallet (ADR 0027). Rows another
 * wallet signed are left out.
 */
export async function listPublishedBy(ctx: PublishedContext, wallet: Address): Promise<PublishedDelegation[]> {
  const signer = getAddress(wallet)
  const byPublisher = ctx.publisher
    ? [
        {
          creator_id: { _eq: getAddress(ctx.publisher) },
          // the address, without 0x and in any case, appears in the payload's wallets
          subject: { value: { thing: { description: { _ilike: `%${signer.slice(2)}%` } } } },
        },
      ]
    : []
  const rows = await readRows(ctx, { _or: [{ creator_id: { _eq: signer } }, ...byPublisher] })
  const own = rows.filter((r) => r.publication && getAddress(r.publication.delegatorWallet) === signer)
  return Promise.all(own.map((r) => assess(ctx, r)))
}

const disabledAbi = parseAbi(['function disabledDelegations(bytes32 hash) view returns (bool)'])

/**
 * The graph the cycle warning walks (ADR 0004): one edge per live
 * publication, from the wallet that hands the voice on (the owner of a
 * delegation, the carrier of a relay) to the delegate. A publication counts
 * when it is readable, for this chain, published by its signer or the Quest
 * publisher (ADR 0027) and not disabled. Signatures are not checked here: a warning needs who points at
 * whom, not a vote.
 */
export async function delegationEdges(ctx: PublishedContext): Promise<DelegationEdge[]> {
  const candidates = (await readRows(ctx, {}, GRAPH_LIMIT)).flatMap((r) =>
    // a wallet's link to its own manager is not an edge
    !rowFault(ctx, r) && r.publication && r.delegate && !isRoot(r.publication.delegation) ? [{ publication: r.publication, delegate: r.delegate }] : [],
  )
  const [faults, disabled] = await Promise.all([
    Promise.all(candidates.map((r) => accountsFault(ctx, r.publication))),
    Promise.all(
      candidates.map((r) =>
        ctx.client.readContract({
          address: FRAMEWORK.delegationManager,
          abi: disabledAbi,
          functionName: 'disabledDelegations',
          args: [r.publication.delegation.hash],
        }),
      ),
    ),
  ])
  return candidates
    .filter((_, i) => !faults[i] && !disabled[i])
    .map((r) => ({ from: getAddress(r.publication.delegatorWallet), to: r.delegate }))
}
