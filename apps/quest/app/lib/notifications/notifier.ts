import { ROOT_AUTHORITY } from '@metamask/smart-accounts-kit'
import { getAbiItem, getAddress, isAddress, parseAbiItem, type Address, type Hex, type PublicClient } from 'viem'
import { z } from 'zod'

import { delegationTerms, expiryOf } from '../delegation/delegations'
import { FRAMEWORK } from '../delegation/framework'
import { decodePublication } from '../delegation/publication'
import { publicationSigner } from '../delegation/published-delegations'
import { questVoteEnforcerAbi, type QuestVoteEnforcerConfig } from '../delegation/quest-vote-enforcer'
import { readEntries } from '../quest/resolution-reads'
import { parseTimestampAtomText, type GraphqlRequest } from '../quest/schedule'
import { formatNotice, type MessageContext } from './messages'
import {
  castLines,
  castsFromLogs,
  DELEGATES_CLOSE_BEFORE,
  dueTimed,
  type DepositLog,
  type Notice,
  type ScheduledQuest,
  type UsedLog,
} from './notices'

/**
 * One pass of the Discord notifier (spec/brainstorm/discord-notifications.md
 * "Where it runs"): what happened since the last pass, read from the chain
 * and the indexer, worded and posted, with the state to keep for the next
 * pass. It holds no key and sends no transaction. The network (chain,
 * indexer, Discord) and the state store are passed in: `.server/notifier.ts`
 * wires the real ones.
 *
 * Nothing is sent twice: each message has a key kept in the state once it is
 * posted, and the block cursor moves only when a whole range was handled. A
 * failed post stops the pass; the next one resumes from the same state.
 */

export type NotifierState = {
  /** The last block whose casts were handled; null before the first pass. */
  lastBlock: string | null
  /** The newest publication handled, as the indexer dates it (ISO); null before the first pass. */
  lastPublishedAt: string | null
  /** Keys of the messages posted, newest last, capped. */
  sent: string[]
  /** Per quest (lowercase id), the owners a delegate cast for: named when the last day opens. */
  castOwners: Record<string, string[]>
}

export const EMPTY_STATE: NotifierState = { lastBlock: null, lastPublishedAt: null, sent: [], castOwners: {} }

export const stateSchema = z.object({
  lastBlock: z.string().regex(/^\d+$/).nullable(),
  lastPublishedAt: z.string().nullable(),
  sent: z.array(z.string()),
  castOwners: z.record(z.array(z.string())),
})

/** Keys kept: far more than one pass posts, so a retried range is never posted again. */
const SENT_LIMIT = 2000
/** Blocks read per pass at most: a long stop is caught up over several passes. */
const BLOCKS_PER_PASS = 20_000n
const PUBLICATIONS_PER_PASS = 50
const QUESTS_LIMIT = 200

export type NotifierDeps = {
  client: Pick<PublicClient, 'getBlock' | 'getLogs'>
  gql: GraphqlRequest
  config: QuestVoteEnforcerConfig
  /** The `delegates to` predicate's term id; null when it does not exist on this chain. */
  predicateId: Hex | null
  /** The Quest publisher's wallet (ADR 0027), whose publications count like their signer's. */
  publisher: Address | null
  /** The quest admins whose timestamp atoms schedule a quest. */
  admins: readonly string[]
  /** Labels of the collection and of the schedule predicates. */
  labels: { bestOf: string; collection: string; startsOn: string; endsOn: string }
  /** Posts one message; throws when Discord refuses it. */
  post: (content: string) => Promise<void>
  message: Omit<MessageContext, 'nameOf'>
  log?: (line: string) => void
}

const usedEvent = getAbiItem({ abi: questVoteEnforcerAbi, name: 'DelegationUsed' })
const depositedEvent = parseAbiItem(
  'event Deposited(address indexed sender, address indexed receiver, bytes32 indexed termId, uint256 curveId, uint256 assets, uint256 assetsAfterFees, uint256 shares, uint256 totalShares, uint8 vaultType)',
)

const QUESTS = /* GraphQL */ `
  query NotifierQuests($bestOf: String!, $collection: String!, $admins: [String!]!, $limit: Int!) {
    triples(where: { predicate: { label: { _eq: $bestOf } }, object: { label: { _eq: $collection } } }, limit: $limit) {
      subject {
        term_id
        label
        as_subject_triples {
          predicate {
            label
          }
          object {
            data
          }
          positions(where: { account_id: { _in: $admins }, shares: { _gt: "0" } }, limit: 1) {
            account_id
          }
        }
      }
    }
  }
`
const questsSchema = z.object({
  triples: z.array(
    z.object({
      subject: z
        .object({
          term_id: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
          label: z.string().nullable(),
          as_subject_triples: z.array(
            z.object({
              predicate: z.object({ label: z.string().nullable() }).nullable(),
              object: z.object({ data: z.string().nullable() }).nullable(),
              positions: z.array(z.object({ account_id: z.string() })),
            }),
          ),
        })
        .nullable(),
    }),
  ),
})

/**
 * Every quest with its title, and its schedule when a listed admin holds
 * timestamp atoms for it (ADR 0002): the only schedules the enforcer reads,
 * so the only ones with a delegate window. The latest held instant wins, as
 * in `resolveQuestSchedule`.
 */
export async function readQuests(deps: Pick<NotifierDeps, 'gql' | 'admins' | 'labels'>): Promise<{ titles: Map<string, string>; scheduled: ScheduledQuest[] }> {
  // the indexer stores account ids checksummed; both spellings are asked for
  const admins = [...new Set(deps.admins.filter((a) => isAddress(a, { strict: false })).flatMap((a) => [getAddress(a), a.toLowerCase()]))]
  const { triples } = questsSchema.parse(
    await deps.gql(QUESTS, { bestOf: deps.labels.bestOf, collection: deps.labels.collection, admins, limit: QUESTS_LIMIT }),
  )
  const titles = new Map<string, string>()
  const scheduled: ScheduledQuest[] = []
  for (const { subject } of triples) {
    if (!subject || titles.has(subject.term_id.toLowerCase())) continue
    const title = subject.label ?? 'an unnamed quest'
    titles.set(subject.term_id.toLowerCase(), title)
    const held = (predicate: string) => {
      const times = subject.as_subject_triples
        .filter((t) => t.predicate?.label === predicate && t.positions.length > 0)
        .map((t) => parseTimestampAtomText(t.object?.data))
        .filter((s): s is number => s !== null)
      return times.length > 0 ? BigInt(Math.max(...times)) : null
    }
    const start = held(deps.labels.startsOn)
    const end = held(deps.labels.endsOn)
    // the regex above admits only 32-byte hex
    if (start !== null && end !== null) scheduled.push({ id: subject.term_id as Hex, title, start, end })
  }
  return { titles, scheduled }
}

const NAMES = /* GraphQL */ `
  query NotifierNames($ids: [String!]!) {
    accounts(where: { id: { _in: $ids } }) {
      id
      label
    }
  }
`
const namesSchema = z.object({ accounts: z.array(z.object({ id: z.string(), label: z.string().nullable() })) })

/** The names of the wallets a pass mentions; a failed read names nobody, the messages still go out with addresses. */
async function readNames(gql: GraphqlRequest, wallets: readonly Address[]): Promise<(address: Address) => string | null> {
  const names = new Map<string, string>()
  if (wallets.length > 0) {
    try {
      const ids = [...new Set(wallets.flatMap((w) => [getAddress(w), w.toLowerCase()]))]
      for (const a of namesSchema.parse(await gql(NAMES, { ids })).accounts) {
        // the indexer labels an unnamed account with its shortened address: not a name
        if (a.label && !/^0x[0-9a-f]/i.test(a.label)) names.set(a.id.toLowerCase(), a.label)
      }
    } catch {
      // addresses only
    }
  }
  return (address) => names.get(address.toLowerCase()) ?? null
}

const PUBLICATIONS = /* GraphQL */ `
  query NotifierPublications($predicate: String!, $after: timestamptz!, $limit: Int!) {
    triples(where: { predicate_id: { _eq: $predicate }, created_at: { _gt: $after } }, order_by: { created_at: asc }, limit: $limit) {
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
const publicationsSchema = z.object({
  triples: z.array(
    z.object({
      term_id: z.string(),
      created_at: z.string(),
      creator_id: z.string(),
      subject: z.object({ value: z.object({ thing: z.object({ description: z.string().nullable() }).nullable() }).nullable() }).nullable(),
      object: z.object({ data: z.string().nullable() }).nullable(),
    }),
  ),
})

type Keyed = { key: string; notice: Notice }

/** The casts of blocks `from`..`to`, each with its split named from the quest's entries. */
async function readCasts(
  deps: NotifierDeps,
  { from, to, quests }: { from: bigint; to: bigint; quests: Awaited<ReturnType<typeof readQuests>> },
): Promise<Keyed[]> {
  const usedLogs = await deps.client.getLogs({
    address: deps.config.enforcer,
    event: usedEvent,
    // only the canonical manager's uses count: anyone can call the enforcer under their own address (ADR 0008)
    args: { delegationManager: FRAMEWORK.delegationManager },
    fromBlock: from,
    toBlock: to,
  })
  const used: UsedLog[] = usedLogs.flatMap((l) =>
    l.args.questId && l.args.wallet && l.args.redeemer
      ? [{ txHash: l.transactionHash, questId: l.args.questId, wallet: l.args.wallet, redeemer: l.args.redeemer }]
      : [],
  )
  if (used.length === 0) return []
  const owners = [...new Set(used.map((u) => getAddress(u.wallet)))]
  const depositLogs = await deps.client.getLogs({
    address: deps.config.multivault,
    event: depositedEvent,
    args: { receiver: owners },
    fromBlock: from,
    toBlock: to,
  })
  const deposits: DepositLog[] = depositLogs.flatMap((l) =>
    l.args.receiver && l.args.termId && l.args.assets !== undefined
      ? [{ txHash: l.transactionHash, receiver: l.args.receiver, termId: l.args.termId, assets: l.args.assets }]
      : [],
  )
  const casts = castsFromLogs(used, deposits)
  const entriesOf = new Map<string, Awaited<ReturnType<typeof readEntries>>>()
  const out: Keyed[] = []
  for (const cast of casts) {
    const questKey = cast.questId.toLowerCase()
    if (!entriesOf.has(questKey)) entriesOf.set(questKey, await readEntries(deps.gql, { questId: cast.questId, before: new Date().toISOString() }))
    const { lines, total } = castLines(cast.deposits, entriesOf.get(questKey) ?? [])
    const scheduled = quests.scheduled.find((q) => q.id.toLowerCase() === questKey)
    out.push({
      key: `cast:${cast.txHash}:${cast.questId}:${cast.owner}`.toLowerCase(),
      notice: {
        kind: 'cast',
        questId: cast.questId,
        questTitle: quests.titles.get(questKey) ?? 'a quest',
        owner: cast.owner,
        delegate: cast.delegate,
        txHash: cast.txHash,
        lines,
        total,
        ownerUntil: scheduled ? scheduled.end : null,
      },
    })
  }
  return out
}

/** The delegations and relays published after `after`, oldest first, with the newest date read. */
async function readPublications(
  deps: NotifierDeps,
  { after, quests }: { after: string; quests: Awaited<ReturnType<typeof readQuests>> },
): Promise<{ notices: Keyed[]; newest: string | null }> {
  if (!deps.predicateId) return { notices: [], newest: null }
  const { triples } = publicationsSchema.parse(await deps.gql(PUBLICATIONS, { predicate: deps.predicateId, after, limit: PUBLICATIONS_PER_PASS }))
  const notices: Keyed[] = []
  for (const t of triples) {
    const publication = decodePublication(t.subject?.value?.thing?.description)
    const delegate = t.object?.data
    if (!publication || publication.chainId !== deps.config.chainId || !delegate || !isAddress(delegate, { strict: false })) continue
    const { delegation } = publication
    if (getAddress(delegation.delegate) !== getAddress(delegate)) continue
    const terms = delegationTerms(delegation, deps.config)
    const signer = publicationSigner({ config: deps.config }, publication)
    const creator = isAddress(t.creator_id, { strict: false }) ? getAddress(t.creator_id) : null
    // announced only when its signer published it, or the Quest publisher, which verified it first (ADR 0027)
    if (!terms || !signer || !creator || (creator !== signer && creator !== (deps.publisher ? getAddress(deps.publisher) : null))) continue
    const collection = terms.domainId.toLowerCase() === deps.config.collectionId.toLowerCase()
    notices.push({
      key: `voice:${delegation.hash}`.toLowerCase(),
      notice: {
        kind: 'new-voice',
        owner: getAddress(terms.wallet),
        from: signer,
        delegate: getAddress(delegate),
        relay: delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase(),
        questTitle: collection ? null : (quests.titles.get(terms.domainId.toLowerCase()) ?? 'one quest'),
        capPerQuest: terms.capPerQuest,
        expiresAt: expiryOf(delegation),
      },
    })
  }
  return { notices, newest: triples.length > 0 ? triples[triples.length - 1].created_at : null }
}

const walletsOf = (notice: Notice): Address[] => {
  switch (notice.kind) {
    case 'cast':
      return [notice.owner, notice.delegate]
    case 'last-day':
      return notice.owners
    case 'new-voice':
      return [notice.owner, notice.from, notice.delegate]
    case 'delegates-open':
      return []
  }
}

/**
 * One pass. The first one posts nothing about the past: it starts at the
 * latest block and at the present time. `save` is called after every posted
 * message and at the end, so a stop in the middle loses nothing.
 */
export async function runPass(deps: NotifierDeps, state: NotifierState, save: (state: NotifierState) => Promise<void>): Promise<NotifierState> {
  const block = await deps.client.getBlock()
  if (block.number === null) throw new Error('The latest block has no number yet')
  const head = block.number
  const now = block.timestamp
  if (state.lastBlock === null || state.lastPublishedAt === null) {
    const first: NotifierState = { ...state, lastBlock: head.toString(), lastPublishedAt: new Date(Number(now) * 1000).toISOString() }
    await save(first)
    deps.log?.(`first pass: starting at block ${head}`)
    return first
  }

  const quests = await readQuests(deps)
  const from = BigInt(state.lastBlock) + 1n
  const to = head - from >= BLOCKS_PER_PASS ? from + BLOCKS_PER_PASS - 1n : head
  const casts = from <= to ? await readCasts(deps, { from, to, quests }) : []
  const publications = await readPublications(deps, { after: state.lastPublishedAt, quests })

  let next: NotifierState = { ...state, sent: [...state.sent], castOwners: { ...state.castOwners } }
  const sent = new Set(next.sent)
  // the owners cast for are recorded before the timed events are worded: a cast and the last day may fall in one pass
  for (const { notice } of casts) {
    if (notice.kind !== 'cast') continue
    const key = notice.questId.toLowerCase()
    next.castOwners[key] = [...new Set([...(next.castOwners[key] ?? []), notice.owner])]
  }
  const timed: Keyed[] = dueTimed(quests.scheduled, now, sent).map((t) => ({
    key: t.key,
    notice:
      t.kind === 'delegates-open'
        ? { kind: 'delegates-open', questId: t.quest.id, questTitle: t.quest.title, closesAt: t.quest.end - DELEGATES_CLOSE_BEFORE }
        : {
            kind: 'last-day',
            questId: t.quest.id,
            questTitle: t.quest.title,
            end: t.quest.end,
            owners: (next.castOwners[t.quest.id.toLowerCase()] ?? []).filter((a) => isAddress(a)).map((a) => getAddress(a)),
          },
  }))

  const due = [...casts, ...publications.notices, ...timed].filter((n) => !sent.has(n.key))
  const nameOf = await readNames(deps.gql, due.flatMap((n) => walletsOf(n.notice)))
  for (const { key, notice } of due) {
    await deps.post(formatNotice(notice, { ...deps.message, nameOf }))
    next = { ...next, sent: [...next.sent, key].slice(-SENT_LIMIT) }
    await save(next)
  }
  // quests that ended keep no owner list
  const live = new Set(quests.scheduled.filter((q) => q.end >= now).map((q) => q.id.toLowerCase()))
  next = {
    ...next,
    lastBlock: to >= from ? to.toString() : state.lastBlock,
    lastPublishedAt: publications.newest ?? state.lastPublishedAt,
    castOwners: Object.fromEntries(Object.entries(next.castOwners).filter(([questId]) => live.has(questId))),
  }
  await save(next)
  if (due.length > 0) deps.log?.(`posted ${due.length} message${due.length === 1 ? '' : 's'}, through block ${next.lastBlock}`)
  return next
}
