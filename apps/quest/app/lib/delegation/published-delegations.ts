import { ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getAddress, isAddress, isHex, parseAbi, size, stringToHex, type Address, type Hex, type PublicClient } from 'viem'
import { z } from 'zod'

import { multivaultV2Abi } from '../intuition/abi'
import type { GraphqlRequest } from '../quest/schedule'
import { verifyChain, type ChainFault } from './chain-verification'
import type { DelegationEdge } from './cycles'
import { delegationTerms, expiryOf } from './delegations'
import { FRAMEWORK } from './framework'
import { decodePublication, type Publication } from './publication'
import type { QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import type { SignedDelegation } from './signing'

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
}

export type PublicationFault =
  /** The indexer has no parsable payload for the delegation atom (yet). */
  | { kind: 'unreadable' }
  | { kind: 'other-chain'; chainId: number }
  /** The payload's delegate is not the account the triple points at. */
  | { kind: 'delegate-mismatch'; delegate: Address }
  /** Someone other than the signing wallet published it. */
  | { kind: 'not-published-by-signer'; publisher: Address; signer: Address | null }
  /** A relay whose parent is not published. */
  | { kind: 'parent-missing' }
  | { kind: 'chain'; fault: ChainFault }

type Published = { tripleId: Hex; publishedAt: string; delegate: Address | null }

export type PublishedDelegation =
  | (Published & {
      usable: true
      delegate: Address
      owner: Address
      /** Leaf to root, as `redeemDelegations` takes it. */
      chain: SignedDelegation[]
    })
  | (Published & { usable: false; fault: PublicationFault })

/** Rows read per query; a wallet with more publications sees the newest only. */
const ROW_LIMIT = 250
/** The whole graph for the cycle warning; documented bound on the scan. */
const GRAPH_LIMIT = 1000
/** Links walked up from a relay before giving up on its parent. */
const MAX_CHAIN_LENGTH = 8

const PUBLISHED_DELEGATIONS = /* GraphQL */ `
  query QuestDelegations($where: triples_bool_exp!, $limit: Int!) {
    triples(where: $where, order_by: [{ created_at: desc }, { term_id: asc }], limit: $limit) {
      term_id
      created_at
      creator_id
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
      subject: z
        .object({ value: z.object({ thing: z.object({ description: z.string().nullable() }).nullable() }).nullable() })
        .nullable(),
      object: z.object({ data: z.string().nullable() }).nullable(),
    }),
  ),
})

type Row = Published & { publisher: Address; publication: Publication | null }

async function readRows(ctx: PublishedContext, filter: Record<string, unknown>, limit = ROW_LIMIT): Promise<Row[]> {
  const where = { predicate_id: { _eq: ctx.predicateId }, ...filter }
  const { triples } = rowsSchema.parse(await ctx.gql(PUBLISHED_DELEGATIONS, { where, limit }))
  return triples.map((t) => {
    const data = t.object?.data
    return {
      tripleId: t.term_id as Hex, // refined to a 32-byte hex by the schema
      publishedAt: t.created_at,
      publisher: getAddress(t.creator_id),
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

const isRelay = (delegation: Delegation) => delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase()

/** The wallet whose signature a publication carries: the owner its terms name for a delegation, the delegator for a relay. */
function signerOf(ctx: PublishedContext, delegation: Delegation): Address | null {
  if (isRelay(delegation)) return getAddress(delegation.delegator)
  const wallet = delegationTerms(delegation, ctx.config)?.wallet
  return wallet ? getAddress(wallet) : null
}

/** The first fault a row shows from its payload and publisher alone, before any chain read. */
function rowFault(ctx: PublishedContext, row: Row): PublicationFault | null {
  const { publication } = row
  if (!publication) return { kind: 'unreadable' }
  if (publication.chainId !== ctx.config.chainId) return { kind: 'other-chain', chainId: publication.chainId }
  const { delegation } = publication
  if (!row.delegate || getAddress(delegation.delegate) !== row.delegate) {
    return { kind: 'delegate-mismatch', delegate: getAddress(delegation.delegate) }
  }
  const signer = signerOf(ctx, delegation)
  if (!signer || signer !== row.publisher) return { kind: 'not-published-by-signer', publisher: row.publisher, signer }
  return null
}

/** The chain of a relay, leaf to root, from its ancestors' publications; null when a parent is missing. */
async function chainOf(ctx: PublishedContext, leaf: Publication): Promise<SignedDelegation[] | null> {
  const chain = [leaf.delegation]
  let link = leaf
  while (isRelay(link.delegation)) {
    if (chain.length >= MAX_CHAIN_LENGTH) return null
    const authority = link.delegation.authority.toLowerCase()
    const candidates = await readRows(ctx, { object_id: { _eq: await accountAtomId(ctx, link.delegation.delegator) } })
    const parent = candidates.find(
      (r) => r.publication?.chainId === ctx.config.chainId && r.publication.delegation.hash.toLowerCase() === authority,
    )?.publication
    if (!parent) return null
    chain.push(parent.delegation)
    link = parent
  }
  return chain
}

/** A row's verdict: its own faults, then its chain rebuilt and verified on chain. */
async function assess(ctx: PublishedContext, row: Row): Promise<PublishedDelegation> {
  const base: Published = { tripleId: row.tripleId, publishedAt: row.publishedAt, delegate: row.delegate }
  const fault = rowFault(ctx, row)
  if (fault || !row.publication) return { ...base, usable: false, fault: fault ?? { kind: 'unreadable' } }
  const chain = await chainOf(ctx, row.publication)
  if (!chain) return { ...base, usable: false, fault: { kind: 'parent-missing' } }
  const { delegation } = row.publication
  const verdict = await verifyChain(ctx.client, chain, { redeemer: delegation.delegate, config: ctx.config })
  if (!verdict.ok) return { ...base, usable: false, fault: { kind: 'chain', fault: verdict.fault } }
  return { ...base, usable: true, delegate: getAddress(delegation.delegate), owner: verdict.owner, chain }
}

/**
 * The chains `wallet` can carry: every publication to its account, each
 * verified, relays with their chain rebuilt; unusable ones come back with
 * their fault. Newest first.
 */
export async function findCarried(ctx: PublishedContext, wallet: Address): Promise<PublishedDelegation[]> {
  const rows = await readRows(ctx, { object_id: { _eq: await accountAtomId(ctx, wallet) } })
  return Promise.all(rows.map((r) => assess(ctx, r)))
}

/** What `wallet` published, delegations and relays, newest first: "whom I delegate to". */
export async function listPublishedBy(ctx: PublishedContext, wallet: Address): Promise<PublishedDelegation[]> {
  const rows = await readRows(ctx, { creator_id: { _eq: getAddress(wallet) } })
  return Promise.all(rows.map((r) => assess(ctx, r)))
}

/** One live publication: who hands a voice on, to whom, whose voice it is and within what limits. */
export type DelegationLink = {
  /** The wallet that hands the voice on: the owner of a delegation, the carrier of a relay. */
  from: Address
  to: Address
  kind: 'delegation' | 'relay'
  /** The wallet whose voice it is, as the link's terms name it; null when the terms do not decode. */
  owner: Address | null
  /** The collection (every quest) or one quest's atom. */
  domainId: Hex | null
  /** The most TRUST, in wei, one vote through it deposits on a quest. */
  capPerQuest: bigint | null
  /** Unix seconds; null without an expiry. */
  expiresAt: bigint | null
  publishedAt: string
}

/**
 * Every live publication, newest first: readable, for this chain, published
 * by its signer and not disabled. Signatures are not checked here: this says
 * who points at whom, it does not carry a vote. Bounded by `GRAPH_LIMIT`.
 */
export async function delegationLinks(ctx: PublishedContext): Promise<DelegationLink[]> {
  const rows = (await readRows(ctx, {}, GRAPH_LIMIT)).flatMap((r) =>
    !rowFault(ctx, r) && r.publication ? [{ ...r, delegation: r.publication.delegation }] : [],
  )
  const disabled = await Promise.all(
    rows.map((r) =>
      ctx.client.readContract({
        address: FRAMEWORK.delegationManager,
        abi: disabledAbi,
        functionName: 'disabledDelegations',
        args: [r.delegation.hash],
      }),
    ),
  )
  return rows
    .filter((_, i) => !disabled[i])
    .map((r) => {
      const terms = delegationTerms(r.delegation, ctx.config)
      return {
        // rowFault passed: the publisher is the signer
        from: r.publisher,
        to: getAddress(r.delegation.delegate),
        kind: isRelay(r.delegation) ? ('relay' as const) : ('delegation' as const),
        owner: terms ? getAddress(terms.wallet) : null,
        domainId: terms?.domainId ?? null,
        capPerQuest: terms?.capPerQuest ?? null,
        expiresAt: expiryOf(r.delegation),
        publishedAt: r.publishedAt,
      }
    })
}

const disabledAbi = parseAbi(['function disabledDelegations(bytes32 hash) view returns (bool)'])

/**
 * The graph the cycle warning walks (ADR 0004): one edge per live
 * publication (`delegationLinks`), from the wallet that hands the voice on
 * (the owner of a delegation, the carrier of a relay) to the delegate.
 */
export async function delegationEdges(ctx: PublishedContext): Promise<DelegationEdge[]> {
  return (await delegationLinks(ctx)).map(({ from, to }) => ({ from, to }))
}
