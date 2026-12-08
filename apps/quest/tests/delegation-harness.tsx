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
  zeroAddress,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
} from 'viem'
import { entryPoint07Abi } from 'viem/account-abstraction'
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'

import { buildManagerDelegation, buildManagerLink, deriveDelegationManager, managerOf } from '@lib/delegation/delegation-manager'
import { buildRelay } from '@lib/delegation/delegations'
import { FRAMEWORK } from '@lib/delegation/framework'
import { encodePublication } from '@lib/delegation/publication'
import type { QuestVoteEnforcerConfig } from '@lib/delegation/quest-vote-enforcer'
import { signDelegation, type SignedDelegation } from '@lib/delegation/signing'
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

/** A call the hooks sent through the wallet. */
export type Sent = { to: Address; data?: Hex; value?: bigint; gas?: bigint }

type ReadArgs = { address: Address; functionName: string; args?: readonly unknown[] }

/** What the faked network holds; each test sets the parts it needs. The casts below only type the empty starting values. */
export const net = {
  wallet: undefined as Address | undefined,
  signer: OWNER as PrivateKeyAccount,
  /** Wallet → its published link to its delegation manager (`publishManagerLink`). */
  links: {} as Record<Address, SignedDelegation>,
  /** Voting account or delegation manager → its owner, for ERC-1271 and `getCode`. */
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
  /** Every operation of the last `handleOps` sent succeeds: its receipt carries their `UserOperationEvent`. */
  opsSucceed: false,
  /** A revert the preflight `eth_call` reports, if any. */
  callError: null as Error | null,
  sent: [] as Sent[],
  pinned: [] as unknown[],
  block: 1_800_000_000n,
}

export function resetNet(wallet: Address | undefined) {
  Object.assign(net, {
    wallet,
    signer: OWNER,
    owners: {},
    links: {},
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
    opsSucceed: false,
    callError: null,
    sent: [],
    pinned: [],
  })
}

export const atomOf = (data: Hex) => keccak256(data)
export const accountAtom = (wallet: Address) => atomOf(stringToHex(getAddress(wallet)))
export const tripleOf = (s: Hex, p: Hex, o: Hex) => keccak256(concat([s, p, o]))

const ownerOf = (account: Address) =>
  Object.entries(net.owners).find(([va]) => isAddressEqual(va as Address, account))?.[1] // keys are addresses

/** The EntryPoint's success event for each operation of the last `handleOps` the wallet sent (v0.7 hash of the packed operation). */
function lastOpsEvents(): Log[] {
  const last = net.sent[net.sent.length - 1]
  if (!last?.data || !isAddressEqual(last.to, FRAMEWORK.entryPoint)) return []
  const { args } = decodeFunctionData({ abi: entryPoint07Abi, data: last.data })
  const ops = args[0] as ReadonlyArray<{ sender: Address; nonce: bigint; initCode: Hex; callData: Hex; accountGasLimits: Hex; preVerificationGas: bigint; gasFees: Hex; paymasterAndData: Hex }> // handleOps(ops, beneficiary)
  return ops.map((op) => {
    const packed = keccak256(
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [op.sender, op.nonce, keccak256(op.initCode), keccak256(op.callData), op.accountGasLimits, op.preVerificationGas, op.gasFees, keccak256(op.paymasterAndData)],
      ),
    )
    const userOpHash = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }], [packed, FRAMEWORK.entryPoint, BigInt(CHAIN)]))
    // a receipt log: only address, topics and data are read
    return {
      address: FRAMEWORK.entryPoint,
      topics: encodeEventTopics({ abi: entryPoint07Abi, eventName: 'UserOperationEvent', args: { userOpHash, sender: op.sender, paymaster: zeroAddress } }),
      data: encodeAbiParameters([{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }], [0n, true, 0n, 0n]),
    } as unknown as Log
  })
}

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
  waitForTransactionReceipt: async () => ({ status: 'success', logs: net.opsSucceed ? [...net.receiptLogs, ...lastOpsEvents()] : net.receiptLogs }),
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
        const owner = ownerOf(r.address)
        return owner && signer && isAddressEqual(owner, signer) ? '0x1626ba7e' : '0xffffffff'
      }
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
  if (query.includes('MembershipClaims')) return { triples: net.claims }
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
      sendTransaction: async (tx: Sent) => {
        net.sent.push({ to: tx.to, data: tx.data, value: tx.value, gas: tx.gas })
        return `0x${net.sent.length.toString(16).padStart(64, '0')}` as Hex // a transaction hash
      },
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
export const rpcClientMock = { delegationClient: () => fakeClient, MULTICALL3: '0xcA11bde05977b3631167028862bE2a173976CA11' }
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

const pushRow = (creator: Address, account: Address, delegation: SignedDelegation) =>
  net.rows.push({
    tripleId: `0x${(++rowCount).toString(16).padStart(64, '0')}`,
    createdAt: new Date(1_800_000_000_000 + rowCount).toISOString(),
    creator,
    account,
    description: encodePublication({ chainId: CHAIN, delegation, delegatorWallet: creator, delegateWallet: account }).description,
  })

/**
 * `owner`'s delegation manager set up as the app does: deployed, and the
 * voting account's link to it signed by the wallet and published. Once per
 * test: a second call returns the same link.
 */
export async function publishManagerLink(config: QuestVoteEnforcerConfig, owner: PrivateKeyAccount): Promise<SignedDelegation> {
  const known = net.links[owner.address]
  if (known) return known
  const [va, manager] = await Promise.all([deriveVotingAccount(CHAIN, owner.address), deriveDelegationManager(CHAIN, owner.address)])
  net.owners[va.address] = owner.address
  net.owners[manager.address] = owner.address
  const link = await signDelegation(
    walletClientFor(owner),
    buildManagerLink({ multivault: config.multivault, votingAccount: va.address, manager }),
    CHAIN,
  )
  net.links[owner.address] = link
  pushRow(owner.address, owner.address, link)
  return link
}

/** A delegation from `owner`'s delegation manager to `delegate`'s (a wallet), signed and published as the app does. */
export async function publishDelegation(
  config: QuestVoteEnforcerConfig,
  owner: PrivateKeyAccount,
  delegate: Address,
  { cap = 10n ** 18n, domainId = config.collectionId, expiresAt }: { cap?: bigint; domainId?: Hex; expiresAt?: bigint } = {},
): Promise<SignedDelegation> {
  const link = await publishManagerLink(config, owner)
  const delegation = await signDelegation(
    walletClientFor(owner),
    buildManagerDelegation({
      config,
      link,
      ownerWallet: owner.address,
      delegateManager: await managerOf(CHAIN, delegate),
      domainId,
      capPerQuest: cap,
      expiresAt,
    }),
    CHAIN,
  )
  pushRow(owner.address, delegate, delegation)
  return delegation
}

/** A relay of `parent` from `carrier`'s delegation manager to `next`'s (a wallet), signed and published by the carrier as the app does. */
export async function publishRelay(
  config: QuestVoteEnforcerConfig,
  carrier: PrivateKeyAccount,
  parent: SignedDelegation,
  next: Address,
  { cap, domainId }: { cap?: bigint; domainId?: Hex } = {},
): Promise<SignedDelegation> {
  const [mine, theirs] = await Promise.all([managerOf(CHAIN, carrier.address), managerOf(CHAIN, next)])
  // the carrier signs as its manager's owner: the manager has code
  net.owners[mine] = carrier.address
  const relay = await signDelegation(
    walletClientFor(carrier),
    buildRelay({ config, parent, carrierWallet: mine, nextWallet: theirs, capPerQuest: cap, domainId }),
    CHAIN,
  )
  pushRow(carrier.address, next, relay)
  return relay
}
