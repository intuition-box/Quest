import type { ReactNode } from 'react'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  concat,
  createWalletClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  isAddressEqual,
  keccak256,
  recoverAddress,
  stringToHex,
  verifyTypedData,
  zeroAddress,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
} from 'viem'
import { entryPoint07Abi } from 'viem/account-abstraction'
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'

import { deriveDelegationManager, type DelegationManager } from '@lib/delegation/delegation-manager'
import { buildDelegation, buildRelay } from '@lib/delegation/delegations'
import { FRAMEWORK } from '@lib/delegation/framework'
import { signDelegationWithKey, type ManagerKey } from '@lib/delegation/manager-key'
import { buildManagerLink, delegateLinkOf, signManagerLink, type DelegateLink } from '@lib/delegation/manager-link'
import { encodeManagerPublication, encodePublication, type PublicationKind } from '@lib/delegation/publication'
import type { QuestVoteEnforcerConfig } from '@lib/delegation/quest-vote-enforcer'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
import type { KeyStorage } from '@lib/delegation/manager-key-store'
import { userOpHash } from '@lib/delegation/user-operation'
import { deriveVotingAccount } from '@lib/delegation/voting-account'

/**
 * The network boundary of the delegation hooks, faked for their tests: the
 * wallet connection (wagmi), the chain (a public client answering by
 * function name), the indexer (GraphQL) and the IPFS pin. Each test file
 * mocks those modules with the objects below and sets `net` per test.
 */

export const CHAIN = 13579
export const PREDICATE: Hex = `0x${'d7'.repeat(32)}`

// Throwaway keys, used only to sign typed data offline in these tests.
export const OWNER = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
export const DELEGATE = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a')
export const OTHER = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6')

/** Each test wallet's browser key, kept in this browser once it is onboarded (throwaway Hardhat keys). */
const BROWSER_KEYS: Record<Address, Hex> = {
  [OWNER.address]: '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  [DELEGATE.address]: '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
  [OTHER.address]: '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6',
}
const ACCOUNTS = [OWNER, DELEGATE, OTHER]

/** A call the hooks sent through the wallet. */
export type Sent = { to: Address; data?: Hex; value?: bigint; gas?: bigint }

type ReadArgs = { address: Address; functionName: string; args?: readonly unknown[] }

/** What the faked network holds; each test sets the parts it needs. The casts below only type the empty starting values. */
export const net = {
  wallet: undefined as Address | undefined,
  signer: OWNER as PrivateKeyAccount,
  /** Voting account → its owner, for ERC-1271 and `getCode`. */
  owners: {} as Record<Address, Address>,
  balances: {} as Record<Address, bigint>,
  disabled: new Set<string>(),
  /** Indexer rows: one `(delegation, delegates to, account)` triple each. */
  rows: [] as Array<{ tripleId: Hex; createdAt: string; creator: Address; account: Address; description: string }>,
  predicateExists: true,
  /** Extra contract reads a test answers, by function name. */
  reads: {} as Record<string, (r: ReadArgs) => unknown>,
  approvalLogs: [] as unknown[],
  redeemedLogs: [] as unknown[],
  /** The `eth_getLogs` requests made, and an error every one of them fails with, if set. */
  logQueries: [] as Array<{ address: Address; args?: Record<string, unknown>; fromBlock?: bigint }>,
  logsError: null as Error | null,
  /** Transaction hash (lowercase) → its sender, for `getTransaction`; a hash not listed fails. */
  txSenders: {} as Record<string, Address>,
  txReads: [] as string[],
  receiptLogs: [] as Log[],
  /** The delegate signal's world: membership claims, each quest's entries, who holds what (`account:term`, lowercase), the reads made. */
  claims: [] as Array<{ term_id: Hex; subject: { data: string } }>,
  questEntries: {} as Record<string, unknown[]>,
  holdings: {} as Record<string, bigint>,
  entryQueries: [] as Array<Record<string, unknown>>,
  multicalls: [] as Array<{ blockNumber?: bigint; calls: number }>,
  /** Block timestamps for the snapshot search: block n is mined at `blockTime(n)`; the latest block. */
  blockTime: undefined as ((block: bigint) => bigint) | undefined,
  latest: 1000n,
  /** A revert the preflight `eth_call` reports, if any. */
  callError: null as Error | null,
  sent: [] as Sent[],
  pinned: [] as unknown[],
  block: 1_800_000_000n,
  /** This browser's IndexedDB: the key store's records, by id. */
  stored: new Map<string, string>(),
  /** Delegation manager → its signers, for `isSigner` and `getSigners`. */
  signers: {} as Record<Address, Address[]>,
  /** Manager-link rows on the indexer: `(wallet, has delegation manager, L)` triples. */
  managerLinkRows: [] as Array<{ creator: Address; description: string }>,
  /** Each user operation sent through `handleOps` succeeds unless this says otherwise; null: the EntryPoint logs no event. */
  userOpSucceeds: true as boolean | null,
  /** Transaction hash (lowercase) → its receipt logs. */
  txLogs: {} as Record<string, Log[]>,
  /** Who sent each transaction, in order: the wallet or the key. */
  senders: [] as Array<'wallet' | 'key'>,
  maxFeePerGas: 1n,
  /** The wallets onboarded on the delegation manager, by wallet: their DM, key and manager link. */
  members: {} as Record<Address, Member>,
  /** Called on every transaction sent: a test moves its faked chain here. */
  onSend: undefined as ((tx: Sent, by: 'wallet' | 'key', from: Address) => void) | undefined,
}

export function resetNet(wallet: Address | undefined) {
  Object.assign(net, {
    wallet,
    signer: OWNER,
    owners: {},
    balances: {},
    disabled: new Set<string>(),
    rows: [],
    predicateExists: true,
    reads: {},
    approvalLogs: [],
    redeemedLogs: [],
    logQueries: [],
    logsError: null,
    txSenders: {},
    txReads: [],
    receiptLogs: [],
    claims: [],
    questEntries: {},
    holdings: {},
    entryQueries: [],
    multicalls: [],
    blockTime: undefined,
    latest: 1000n,
    callError: null,
    sent: [],
    pinned: [],
    stored: new Map<string, string>(),
    signers: {},
    managerLinkRows: [],
    userOpSucceeds: true,
    txLogs: {},
    senders: [],
    maxFeePerGas: 1n,
    members: {},
    onSend: undefined,
  })
}

/**
 * The EntryPoint's events for a `handleOps` transaction: one
 * `UserOperationEvent` per operation it carries, its success as
 * `net.userOpSucceeds` says. Any other transaction emits nothing.
 */
function entryPointLogs(tx: Sent): Log[] {
  if (net.userOpSucceeds === null || !tx.data || !isAddressEqual(tx.to, FRAMEWORK.entryPoint)) return []
  const { functionName, args } = decodeFunctionData({ abi: entryPoint07Abi, data: tx.data })
  if (functionName !== 'handleOps') return []
  return args[0].map(
    (op) =>
      // a receipt log: only address, topics and data are read
      ({
        address: FRAMEWORK.entryPoint,
        topics: encodeEventTopics({
          abi: entryPoint07Abi,
          eventName: 'UserOperationEvent',
          args: { userOpHash: userOpHash(CHAIN, op), sender: op.sender, paymaster: zeroAddress },
        }),
        data: encodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }], [op.nonce, net.userOpSucceeds === true, 0n, 0n]),
      }) as unknown as Log,
  )
}

/** Records a sent transaction, its hash and its receipt logs (those a test set, else the EntryPoint's). */
function record(tx: Sent, by: 'wallet' | 'key', from: Address): Hex {
  net.sent.push({ to: tx.to, data: tx.data, value: tx.value, gas: tx.gas })
  net.onSend?.(tx, by, from)
  net.senders.push(by)
  const hash = `0x${net.sent.length.toString(16).padStart(64, '0')}` as Hex // a transaction hash
  net.txLogs[hash] = net.receiptLogs.length > 0 ? net.receiptLogs : entryPointLogs(tx)
  return hash
}

export const atomOf = (data: Hex) => keccak256(data)
export const accountAtom = (wallet: Address) => atomOf(stringToHex(getAddress(wallet)))
export const tripleOf = (s: Hex, p: Hex, o: Hex) => keccak256(concat([s, p, o]))

const ownerOf = (account: Address) =>
  Object.entries(net.owners).find(([va]) => isAddressEqual(va as Address, account))?.[1] // keys are addresses

/** The chain: answers the reads the delegation services make, by function name. */
export const fakeClient = {
  getCode: async ({ address }: { address: Address }) => (ownerOf(address) ? '0x60806040' : undefined),
  getBalance: async ({ address }: { address: Address }) =>
    Object.entries(net.balances).find(([a]) => isAddressEqual(a as Address, address))?.[1] ?? 0n,
  getLogs: async (query: { address: Address; args?: Record<string, unknown>; fromBlock?: bigint }) => {
    net.logQueries.push(query)
    if (net.logsError) throw net.logsError
    return isAddressEqual(query.address, FRAMEWORK.delegationManager) ? net.redeemedLogs : net.approvalLogs
  },
  getBlock: async ({ blockNumber }: { blockNumber?: bigint } = {}) => ({
    timestamp: net.blockTime && blockNumber !== undefined ? net.blockTime(blockNumber) : net.block,
  }),
  getBlockNumber: async () => net.latest,
  multicall: async ({ contracts, blockNumber }: { contracts: Array<{ functionName: string; args: readonly unknown[] }>; blockNumber?: bigint }) => {
    net.multicalls.push({ blockNumber, calls: contracts.length })
    return contracts.map((c) =>
      c.functionName === 'getShares' ? (net.holdings[`${c.args[0]}:${c.args[1]}`.toLowerCase()] ?? 0n) : 10n ** 18n,
    )
  },
  getTransaction: async ({ hash }: { hash: Hex }) => {
    net.txReads.push(hash)
    const from = net.txSenders[hash.toLowerCase()]
    if (!from) throw new Error('transaction not found')
    return { hash, from }
  },
  call: async () => {
    if (net.callError) throw net.callError
    return { data: '0x' }
  },
  waitForTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ status: 'success', logs: net.txLogs[hash] ?? net.receiptLogs }),
  verifyTypedData: (args: Parameters<typeof verifyTypedData>[0]) => verifyTypedData(args),
  estimateGas: async () => 21_000n,
  estimateFeesPerGas: async () => ({ maxFeePerGas: net.maxFeePerGas, maxPriorityFeePerGas: 0n }),
  readContract: async (r: ReadArgs) => {
    const args = r.args ?? []
    if (net.reads[r.functionName]) return net.reads[r.functionName](r)
    switch (r.functionName) {
      case 'calculateAtomId':
        return atomOf(args[0] as Hex) // the atom data
      case 'calculateTripleId':
        return tripleOf(args[0] as Hex, args[1] as Hex, args[2] as Hex) // three term ids
      case 'isValidSignature': {
        const [hash, signature] = args as [Hex, Hex] // the ERC-1271 call's two arguments
        const signer = await recoverAddress({ hash, signature }).catch(() => null)
        // a DM answers for any of its signers, a voting account for its owner
        const signers = net.signers[getAddress(r.address)] ?? [ownerOf(r.address)].filter((a): a is Address => !!a)
        return signer && signers.some((a) => isAddressEqual(a, signer)) ? '0x1626ba7e' : '0xffffffff'
      }
      case 'isSigner':
        return (net.signers[getAddress(r.address)] ?? []).some((a) => isAddressEqual(a, args[0] as Address)) // the signer argument
      case 'getSigners':
        return net.signers[getAddress(r.address)] ?? []
      case 'getPackedUserOperationTypedDataHash':
        return keccak256(stringToHex(`op:${r.address}`))
      case 'disabledDelegations':
        return net.disabled.has((args[0] as Hex).toLowerCase()) // the hash argument
      case 'getNonce':
        return 0n
      case 'isTermCreated':
        return true
      case 'getAtomCost':
      case 'getTripleCost':
        return 10n ** 15n
      case 'previewAtomCreate':
      case 'previewTripleCreate':
        return [1n, 1n, 1n]
      default:
        throw new Error(`unexpected read ${r.functionName}`)
    }
  },
} as unknown as PublicClient // only the reads the delegation services make are answered

/** The indexer: the `delegates to` predicate and the published triples, filtered as the queries ask. */
export async function fakeGql(query: string, variables: Record<string, unknown>): Promise<unknown> {
  if (query.includes('GetAtomsByLabel')) {
    return { atoms: net.predicateExists ? [{ term_id: PREDICATE, type: 'Thing' }] : [] }
  }
  if (query.includes('QuestDelegations')) {
    const where = variables.where as { object_id?: { _eq: string }; creator_id?: { _eq: string } } // the documents' only filters
    const triples = net.rows
      .filter((row) => !where.object_id || accountAtom(row.account) === where.object_id._eq)
      .filter((row) => !where.creator_id || isAddressEqual(row.creator, where.creator_id._eq as Address)) // an address filter
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => ({
        term_id: row.tripleId,
        created_at: row.createdAt,
        creator_id: row.creator,
        subject: { value: { thing: { description: row.description } } },
        object: { data: row.account },
      }))
    return { triples }
  }
  if (query.includes('QuestManagerLinks')) {
    return {
      triples: net.managerLinkRows.map((row) => ({
        // the triple's id: one per published payload
        term_id: keccak256(stringToHex(row.description)),
        creator_id: row.creator,
        positions: [],
        object: { value: { thing: { description: row.description } } },
      })),
    }
  }
  if (query.includes('MembershipClaims')) return { triples: net.claims }
  // the Delegations page's domain labels: the fake indexer knows no label
  if (query.includes('DelegationDomains')) return { atoms: [] }
  if (query.includes('QuestEntries')) {
    net.entryQueries.push(variables)
    return { triples: net.questEntries[variables.questId as string] ?? [] }
  }
  throw new Error(`unexpected query ${query.slice(0, 40)}`)
}

/** The connected wallet: signs offline with `account`, records what it sends instead of sending it. */
export const walletClientFor = (account: PrivateKeyAccount) =>
  Object.assign(
    createWalletClient({
      account,
      transport: custom({
        request: async () => {
          throw new Error('no network in this test')
        },
      }),
    }),
    {
      sendTransaction: async (tx: Sent) => record(tx, 'wallet', account.address),
    },
  )

/** Module mocks: `vi.mock('wagmi', async () => (await import('…/delegation-harness')).wagmiMock)`. */
export const wagmiMock = {
  useAccount: () => ({ address: net.wallet }),
  usePublicClient: () => fakeClient,
  useConfig: () => ({}),
}
export const wagmiActionsMock = { getWalletClient: async () => walletClientFor(net.signer) }
export const multivaultMock = {
  useMultivault: () => ({ requireAccount: async () => net.wallet }),
  DEFAULT_SLIPPAGE_BPS: 100n,
}
/** The delegation client: the fake chain. */
export const rpcClientMock = {
  delegationClient: () => fakeClient,
  MULTICALL3: '0xcA11bde05977b3631167028862bE2a173976CA11',
  /** The browser key as sender: records what it sends, as the wallet does. */
  managerKeySubmitter: (key: { privateKey: Hex }) => ({
    address: privateKeyToAccount(key.privateKey).address,
    send: async (tx: Sent) => {
      const hash = record(tx, 'key', privateKeyToAccount(key.privateKey).address)
      return { hash, receipt: { status: 'success', logs: net.txLogs[hash] } }
    },
  }),
}
/** IndexedDB, faked: the key store's records live in `net.stored`. */
export const memoryKeyStorage = (): KeyStorage => ({
  get: async (id) => net.stored.get(id) ?? null,
  set: async (id, value) => void net.stored.set(id, value),
  delete: async (id) => void net.stored.delete(id),
})
export const keyStoreMock = async (actual: () => Promise<Record<string, unknown>>) => ({
  ...(await actual()),
  indexedDbKeyStorage: memoryKeyStorage,
})
export const graphqlMock = { gqlRequest: (query: string, variables: Record<string, unknown>) => fakeGql(query, variables) }
export const indexerMock = { refreshAfterTx: async () => {} }
export const ipfsMock = {
  hashDataToIPFS: async (thing: unknown) => {
    net.pinned.push(thing)
    return { value: thing, ipfsHash: 'ipfs://bafkreidelegation' }
  },
}

/** A fresh react-query cache, no retries by default: a failed read shows at once. */
export const newQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

/** The provider of `client`, for `renderHook`. */
export function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

/** A fresh react-query cache per test. */
export const wrapper = () => wrapperFor(newQueryClient())

let rowCount = 0

/** A wallet-model delegation from `owner`'s voting account to `delegate`, signed and published (ADR 0047: the deprecated readers' tests). */
export async function publishWalletDelegation(
  config: QuestVoteEnforcerConfig,
  owner: PrivateKeyAccount,
  delegate: Address,
  { cap = 10n ** 18n, domainId = config.collectionId, expiresAt }: { cap?: bigint; domainId?: Hex; expiresAt?: bigint } = {},
): Promise<SignedDelegation> {
  const va = (await deriveVotingAccount(CHAIN, owner.address)).address
  net.owners[va] = owner.address
  const delegation = await signDelegation(
    walletClientFor(owner),
    buildDelegation({ config, ownerVotingAccount: va, ownerWallet: owner.address, delegateWallet: delegate, domainId, capPerQuest: cap, expiresAt }),
    CHAIN,
  )
  net.rows.push({
    tripleId: `0x${(++rowCount).toString(16).padStart(64, '0')}`,
    createdAt: new Date(1_800_000_000_000 + rowCount).toISOString(),
    creator: owner.address,
    account: delegate,
    description: encodePublication({ chainId: CHAIN, delegation }).description,
  })
  return delegation
}

/** A wallet-model relay of `parent` from `carrier`'s wallet to `next` (ADR 0047: the deprecated readers' tests). */
export async function publishWalletRelay(
  config: QuestVoteEnforcerConfig,
  carrier: PrivateKeyAccount,
  parent: SignedDelegation,
  next: Address,
  { cap, domainId }: { cap?: bigint; domainId?: Hex } = {},
): Promise<SignedDelegation> {
  const relay = await signDelegation(
    walletClientFor(carrier),
    buildRelay({ config, parent, carrierWallet: carrier.address, nextWallet: next, capPerQuest: cap, domainId }),
    CHAIN,
  )
  net.rows.push({
    tripleId: `0x${(++rowCount).toString(16).padStart(64, '0')}`,
    createdAt: new Date(1_800_000_000_000 + rowCount).toISOString(),
    creator: carrier.address,
    account: next,
    description: encodePublication({ chainId: CHAIN, delegation: relay }).description,
  })
  return relay
}

/** A wallet onboarded on the delegation manager (spec/plan/delegation-manager.md "Setup"). */
export type Member = {
  wallet: Address
  key: ManagerKey
  votingAccount: Address
  manager: DelegationManager
  link: SignedDelegation
  delegateLink: DelegateLink
}

/**
 * Onboards `account` as the setup leaves it: its voting account and DM
 * deployed, the DM's signers the wallet and its browser key (kept in this
 * browser's store), its manager link signed and published. Once per test.
 */
export async function onboard(config: QuestVoteEnforcerConfig, account: PrivateKeyAccount): Promise<Member> {
  const known = net.members[account.address]
  if (known) return known
  const privateKey = BROWSER_KEYS[account.address]
  if (!privateKey) throw new Error(`${account.address} has no browser key in this harness`)
  const key: ManagerKey = { address: privateKeyToAccount(privateKey).address, privateKey }
  const manager = await deriveDelegationManager(CHAIN, account.address, 1)
  const votingAccount = (await deriveVotingAccount(CHAIN, account.address)).address
  net.owners[votingAccount] = account.address
  net.owners[manager.address] = account.address
  net.signers[manager.address] = [account.address, key.address]
  const link = await signManagerLink(
    walletClientFor(account),
    await buildManagerLink({ config, wallet: account.address, capPerQuest: 2n ** 256n - 1n, manager }),
    CHAIN,
  )
  net.managerLinkRows.push({
    creator: account.address,
    description: encodeManagerPublication({ chainId: CHAIN, kind: 'manager-link', from: account.address, to: account.address, delegation: link }).description,
  })
  // loaded here, not at the top: the key store's test mock imports this harness
  const { saveManagerKey } = await import('@lib/delegation/manager-key-store')
  await saveManagerKey(CHAIN, account.address, key, memoryKeyStorage())
  const shape = await delegateLinkOf(config, account.address, link)
  if (!shape.ok) throw new Error(`harness manager link refused: ${shape.reason}`)
  const member = { wallet: account.address, key, votingAccount, manager, link, delegateLink: shape.delegateLink }
  net.members[account.address] = member
  return member
}

/** The DM and link a voice to `wallet` names: its own once onboarded, else its first DM and no link (ADR 0039). */
async function delegateSide(config: QuestVoteEnforcerConfig, wallet: Address): Promise<{ manager: Address; delegateLink: DelegateLink | null }> {
  const account = ACCOUNTS.find((a) => isAddressEqual(a.address, wallet))
  if (!account) return { manager: (await deriveDelegationManager(CHAIN, wallet, 1)).address, delegateLink: null }
  const member = await onboard(config, account)
  return { manager: member.manager.address, delegateLink: member.delegateLink }
}

/** Publishes a v2 payload as `from` does, under `delegates to` naming `to`'s wallet (ADR 0041). */
function publishRow(kind: Exclude<PublicationKind, 'manager-link'>, from: Address, to: Address, delegation: SignedDelegation) {
  net.rows.push({
    tripleId: `0x${(++rowCount).toString(16).padStart(64, '0')}`,
    createdAt: new Date(1_800_000_000_000 + rowCount).toISOString(),
    creator: from,
    account: to,
    description: encodeManagerPublication({ chainId: CHAIN, kind, from, to, delegation }).description,
  })
}

/** A delegation from `owner`'s DM to `delegate`'s, signed by `owner`'s browser key and published as the app does. */
export async function publishDelegation(
  config: QuestVoteEnforcerConfig,
  owner: PrivateKeyAccount,
  delegate: Address,
  { cap = 10n ** 18n, domainId = config.collectionId, expiresAt }: { cap?: bigint; domainId?: Hex; expiresAt?: bigint } = {},
): Promise<SignedDelegation> {
  const from = await onboard(config, owner)
  const to = await delegateSide(config, delegate)
  const delegation = await signDelegationWithKey(
    from.key,
    buildDelegation({ config, managerLink: from.link, delegateManager: to.manager, delegateLink: to.delegateLink, domainId, capPerQuest: cap, expiresAt }),
    CHAIN,
  )
  publishRow('delegation', owner.address, getAddress(delegate), delegation)
  return delegation
}

/** A relay of `parent` from `carrier`'s DM to `next`'s, signed by the carrier's browser key and published. */
export async function publishRelay(
  config: QuestVoteEnforcerConfig,
  carrier: PrivateKeyAccount,
  parent: SignedDelegation,
  next: Address,
  { cap, domainId }: { cap?: bigint; domainId?: Hex } = {},
): Promise<SignedDelegation> {
  const from = await onboard(config, carrier)
  const to = await delegateSide(config, next)
  const relay = await signDelegationWithKey(
    from.key,
    buildRelay({ config, parent, carrierManager: from.manager.address, nextManager: to.manager, delegateLink: to.delegateLink, capPerQuest: cap, domainId }),
    CHAIN,
  )
  publishRow('relay', carrier.address, getAddress(next), relay)
  return relay
}
