import { ROOT_AUTHORITY, type Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  getAddress,
  isAddress,
  isAddressEqual,
  isHex,
  parseAbi,
  size,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { z } from 'zod'

import { multivaultV2Abi } from '../intuition/abi'
import { verifyVoiceChain, type ChainFault } from './chain-verification'
import type { DelegationEdge } from './cycles'
import { FRAMEWORK } from './framework'
import { decodePublication, type GraphqlRequest, type Publication } from './publication'
import { decodeQuestScopeTerms, type QuestScopeConfig } from './quest-scope'
import type { SignedDelegation } from './self-delegation'
import { deriveVotingAccount } from './voting-account'

/**
 * Discovery of the voice delegations and relays published on the graph
 * (ADR 0032, 0037): the voices a wallet can carry, what an owner published,
 * the owner's current fallback delegate (ADR 0038) and the edges the cycle
 * warning walks. Nothing published is trusted before `verifyVoiceChain`.
 */

/** What every read here needs: the indexer, chain reads, the chain's `QuestScope` and the predicate. */
export type PublishedContext = {
  gql: GraphqlRequest
  client: Pick<PublicClient, 'getCode' | 'readContract'>
  questScope: QuestScopeConfig
  /** The `delegates to` predicate's term_id (`resolveDelegatesTo`). */
  predicateId: Hex
}

export type PublicationFault =
  /** The indexer has no parsable payload for the delegation atom (yet). */
  | { kind: 'unreadable' }
  | { kind: 'other-chain'; chainId: number }
  /** The payload's delegate is not the account the triple points at. */
  | { kind: 'delegate-mismatch'; delegate: Address }
  /** Someone other than the signing wallet published it (ADR 0037). */
  | { kind: 'not-published-by-signer'; publisher: Address; signer: Address | null }
  /** A relay whose parent is not published. */
  | { kind: 'parent-missing' }
  | { kind: 'chain'; fault: ChainFault }
  /** A fallback the owner replaced, or a relay rooted in one (ADR 0038). */
  | { kind: 'superseded'; by: Hex | null }

type Published = { tripleId: Hex; publishedAt: string; delegate: Address | null }

export type PublishedVoice =
  | (Published & {
      usable: true
      delegate: Address
      /** Whether the voice's root delegation is the owner's fallback. */
      fallback: boolean
      owner: Address
      /** Leaf to root, as `redeemDelegations` takes it. */
      chain: SignedDelegation[]
    })
  | (Published & { usable: false; fault: PublicationFault })

export type CurrentFallback = { kind: 'none' } | { kind: 'set'; voice: Extract<PublishedVoice, { usable: true }> }

/** Rows read per query; an owner or a delegate with more publications sees the newest only. */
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
        .object({
          value: z.object({ thing: z.object({ description: z.string().nullable() }).nullable() }).nullable(),
        })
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

/** The account atom's term_id: its data is the checksummed address (ADR 0037). */
function accountAtomId(ctx: PublishedContext, wallet: Address): Promise<Hex> {
  return ctx.client.readContract({
    address: ctx.questScope.multivault,
    abi: multivaultV2Abi,
    functionName: 'calculateAtomId',
    args: [stringToHex(getAddress(wallet))],
  })
}

const isRelay = (delegation: Delegation) => delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase()

/** The wallet whose signature a publication carries: the owner named in a voice delegation's `QuestScope`, a relay's delegator. */
function signerOf(ctx: PublishedContext, delegation: Delegation): Address | null {
  if (isRelay(delegation)) return getAddress(delegation.delegator)
  const scope = delegation.caveats.find((c) => isAddressEqual(c.enforcer, ctx.questScope.questScope))
  const wallet = scope ? decodeQuestScopeTerms(scope.terms)?.wallet : undefined
  return wallet ? getAddress(wallet) : null
}

/** The first fault a row shows from its payload and publisher alone, before any chain read. */
function rowFault(ctx: PublishedContext, row: Row): PublicationFault | null {
  const { publication } = row
  if (!publication) return { kind: 'unreadable' }
  if (publication.chainId !== ctx.questScope.chainId) return { kind: 'other-chain', chainId: publication.chainId }
  const { delegation } = publication
  if (!row.delegate || !isAddressEqual(delegation.delegate, row.delegate)) {
    return { kind: 'delegate-mismatch', delegate: getAddress(delegation.delegate) }
  }
  const signer = signerOf(ctx, delegation)
  if (!signer || signer !== row.publisher) return { kind: 'not-published-by-signer', publisher: row.publisher, signer }
  return null
}

/** The chain of a relay, leaf to root, from its ancestors' publications; null when a parent is missing. */
async function chainOf(
  ctx: PublishedContext,
  leaf: Publication,
): Promise<{ chain: SignedDelegation[]; root: Publication } | null> {
  const chain = [leaf.delegation]
  let link = leaf
  while (isRelay(link.delegation)) {
    if (chain.length >= MAX_CHAIN_LENGTH) return null
    const authority = link.delegation.authority.toLowerCase()
    const candidates = await readRows(ctx, { object_id: { _eq: await accountAtomId(ctx, link.delegation.delegator) } })
    const parent = candidates.find(
      (r) => r.publication?.chainId === ctx.questScope.chainId && r.publication.delegation.hash.toLowerCase() === authority,
    )?.publication
    if (!parent) return null
    chain.push(parent.delegation)
    link = parent
  }
  return { chain, root: link }
}

type Assessed = { voice: PublishedVoice; root?: Publication }

/** A row's verdict, every check but the fallback's replacement. */
async function assess(ctx: PublishedContext, row: Row): Promise<Assessed> {
  const base: Published = { tripleId: row.tripleId, publishedAt: row.publishedAt, delegate: row.delegate }
  const fault = rowFault(ctx, row)
  if (fault || !row.publication) return { voice: { ...base, usable: false, fault: fault ?? { kind: 'unreadable' } } }
  const built = await chainOf(ctx, row.publication)
  if (!built) return { voice: { ...base, usable: false, fault: { kind: 'parent-missing' } } }
  const { delegation } = row.publication
  const verdict = await verifyVoiceChain(ctx.client, built.chain, {
    redeemer: delegation.delegate,
    questScope: ctx.questScope,
  })
  if (!verdict.ok) return { voice: { ...base, usable: false, fault: { kind: 'chain', fault: verdict.fault } } }
  return {
    voice: {
      ...base,
      usable: true,
      delegate: getAddress(delegation.delegate),
      fallback: built.root.fallback,
      owner: verdict.owner,
      chain: built.chain,
    },
    root: built.root,
  }
}

/** The owner's current fallback (ADR 0038), from rows that wallet published, newest first. */
async function fallbackAmong(ctx: PublishedContext, owner: Address, rows: Row[]): Promise<CurrentFallback> {
  const candidates = rows.filter((r) => r.publication?.fallback && !isRelay(r.publication.delegation))
  for (const row of candidates) {
    const { voice } = await assess(ctx, row)
    if (voice.usable && voice.owner === getAddress(owner)) return { kind: 'set', voice }
  }
  return { kind: 'none' }
}

/** Marks superseded every usable voice whose root is a fallback its owner replaced (ADR 0038). */
async function withReplacedFallbacks(ctx: PublishedContext, assessed: Assessed[]): Promise<PublishedVoice[]> {
  const current = new Map<Address, Promise<CurrentFallback>>()
  const currentOf = (owner: Address) => {
    if (!current.has(owner)) {
      current.set(
        owner,
        readRows(ctx, { creator_id: { _eq: owner } }).then((rows) => fallbackAmong(ctx, owner, rows)),
      )
    }
    return current.get(owner)! // set just above
  }
  return Promise.all(
    assessed.map(async ({ voice, root }) => {
      if (!voice.usable || !root?.fallback) return voice
      const now = await currentOf(voice.owner)
      const by = now.kind === 'set' ? now.voice.chain[now.voice.chain.length - 1].hash : null
      if (by && by.toLowerCase() === root.delegation.hash.toLowerCase()) return voice
      const { tripleId, publishedAt, delegate } = voice
      return { tripleId, publishedAt, delegate, usable: false as const, fault: { kind: 'superseded' as const, by } }
    }),
  )
}

/**
 * The voices `wallet` can carry: every publication to its account, each
 * verified, relays with their chain rebuilt; unusable ones come back with
 * their fault. Newest first.
 */
export async function findCarriedVoices(ctx: PublishedContext, wallet: Address): Promise<PublishedVoice[]> {
  const rows = await readRows(ctx, { object_id: { _eq: await accountAtomId(ctx, wallet) } })
  return withReplacedFallbacks(ctx, await Promise.all(rows.map((r) => assess(ctx, r))))
}

/** What `wallet` published, voice delegations and relays, newest first: "whom I delegate to". */
export async function listPublishedBy(ctx: PublishedContext, wallet: Address): Promise<PublishedVoice[]> {
  const rows = await readRows(ctx, { creator_id: { _eq: getAddress(wallet) } })
  return withReplacedFallbacks(ctx, await Promise.all(rows.map((r) => assess(ctx, r))))
}

/** The owner's current fallback delegate: their latest fallback publication that verifies (ADR 0038). */
export async function currentFallback(ctx: PublishedContext, owner: Address): Promise<CurrentFallback> {
  return fallbackAmong(ctx, owner, await readRows(ctx, { creator_id: { _eq: getAddress(owner) } }))
}

const disabledAbi = parseAbi(['function disabledDelegations(bytes32 hash) view returns (bool)'])

const isDisabled = (ctx: PublishedContext, hash: Hex) =>
  ctx.client.readContract({
    address: FRAMEWORK.delegationManager,
    abi: disabledAbi,
    functionName: 'disabledDelegations',
    args: [hash],
  })

export type FallbackReplacement =
  /** The new fallback is not the owner's current one yet (not indexed, or it does not verify). */
  | { kind: 'pending' }
  /** The owner's previous fallbacks still live on chain, for one revocation user operation. */
  | { kind: 'ready'; disable: SignedDelegation[] }

/**
 * Replacing the fallback (ADR 0038, 0040): a superseded fallback stays
 * redeemable on chain until its voting account disables it. Once the
 * `replacement` (the new fallback's hash) is the owner's current fallback,
 * this lists every other fallback the owner published from their voting
 * account that is not disabled yet, each once. Before that it is `pending`,
 * so the owner is never left without a fallback while the indexer catches up.
 */
export async function fallbacksToDisable(
  ctx: PublishedContext,
  owner: Address,
  replacement: Hex,
): Promise<FallbackReplacement> {
  const rows = await readRows(ctx, { creator_id: { _eq: getAddress(owner) } })
  const current = await fallbackAmong(ctx, owner, rows)
  const keep = replacement.toLowerCase()
  const root = current.kind === 'set' ? current.voice.chain[current.voice.chain.length - 1] : null
  if (!root || getDelegationHashOffchain(root).toLowerCase() !== keep) return { kind: 'pending' }
  const votingAccount = (await deriveVotingAccount(ctx.questScope.chainId, owner)).address
  const seen = new Set([keep])
  const previous: SignedDelegation[] = []
  for (const r of rows) {
    if (rowFault(ctx, r) || !r.publication?.fallback) continue
    const { delegation } = r.publication
    if (isRelay(delegation) || !isAddressEqual(delegation.delegator, votingAccount)) continue
    const hash = getDelegationHashOffchain(delegation).toLowerCase()
    if (seen.has(hash)) continue
    seen.add(hash)
    previous.push(delegation)
  }
  const disabled = await Promise.all(previous.map((d) => isDisabled(ctx, getDelegationHashOffchain(d))))
  return { kind: 'ready', disable: previous.filter((_, i) => !disabled[i]) }
}

/**
 * The graph the cycle warning walks (spec ch. 5.3, ADR 0036): one edge per
 * live publication, from the wallet that hands the voice on (the owner of a
 * voice delegation, the carrier of a relay) to the delegate. A publication
 * counts when it is readable, for this chain, published by its signer and
 * not disabled; of an owner's fallbacks only the newest such one. Signatures
 * are not checked here: a warning needs who points at whom, not a vote.
 */
export async function delegationEdges(ctx: PublishedContext): Promise<DelegationEdge[]> {
  const rows = (await readRows(ctx, {}, GRAPH_LIMIT)).filter((r) => !rowFault(ctx, r))
  const disabled = await Promise.all(
    rows.map((r) => isDisabled(ctx, r.publication!.delegation.hash)), // rowFault passed: the publication is readable
  )
  const withFallback = new Set<Address>()
  const edges: DelegationEdge[] = []
  rows.forEach((r, i) => {
    if (disabled[i]) return
    const { delegation, fallback } = r.publication! // rowFault passed: the publication is readable
    const from = r.publisher // rowFault passed: the publisher is the signer
    if (fallback) {
      if (withFallback.has(from)) return
      withFallback.add(from)
    }
    edges.push({ from, to: getAddress(delegation.delegate) })
  })
  return edges
}
