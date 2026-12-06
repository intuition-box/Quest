/**
 * End-to-end test of the delegation system on Intuition TESTNET (13579), with
 * real transactions signed by local OWS wallets and driven by the app's own
 * services in `app/lib/delegation/` (not the UI, nothing reimplemented there).
 *
 *   cd apps/quest && bun --env-file=.env scripts/e2e-testnet.ts [--dry-run]
 *
 * Needs INTUITION_PIN_API_KEY and OWS wallets `${OWS_PREFIX}1` … `10` (default
 * prefix "trust-testing-account"); wallet 1 is the quest admin. Testnet only:
 * the chain, RPC, vault and indexer come from the app's network config and the
 * enforcer from `deployments/13579.json`.
 *
 * Scenario (each step asserts its expected outcome and stops on a failure):
 *   0. a dedicated test quest, scheduled with an open delegation window
 *   1. wallets 3..10: voting account deployed, approved DEPOSIT, funded
 *   2. chain W3 -> W4 -> W5: W5 casts W3's voice (relayed by W4) in one transaction
 *   3. W6 delegates to W7 and W8, revokes W8's; W7 casts, W8 cannot
 *   4. W9 edits its split 70/30 -> 50/50: changed delegations disabled, new ones published
 *   5. trap voice (1 wei cap from W10 to W4): W4 saves again, the voice is skipped (zero-cap)
 *   6. W6 withdraws part of its voting account budget
 *   7. indexer signals + delegated-votes.ts: W3's vote reads as W3's, cast by W5
 *
 * Re-runnable: every action checks chain state first; completed sub-steps are
 * recorded in docs/notes/e2e-state-<date>.json (local-only). `--dry-run` reads
 * chain state and simulates (eth_call) the wallet calls it can; it sends nothing
 * (the IPFS pin of the quest and entries is the only write, content-addressed).
 */
import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  formatEther,
  getAddress,
  getTypesForEIP712Domain,
  http,
  isAddressEqual,
  parseAbi,
  parseEther,
  recoverMessageAddress,
  recoverTransactionAddress,
  recoverTypedDataAddress,
  serializeTransaction,
  stringToHex,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from 'viem'
import { toAccount } from 'viem/accounts'

import { accountOpOutcome, accountUserOpHash, buildHandleOpsCall, signAccountUserOp } from '../app/lib/delegation/account-operation'
import { readCarriedVoices, liveRelaysOf, type CarriedVoice, type SignedRelay } from '../app/lib/delegation/carried-voices'
import { findCycle } from '../app/lib/delegation/cycles'
import { delegatedTxHashes, isDelegated, readRedeemers, signalAccount, type DelegatedSignal } from '../app/lib/delegation/delegated-votes'
import { planDelegateChanges, type CurrentDelegation, type DelegateRow } from '../app/lib/delegation/delegate-split'
import { planDelegateVote, type DelegateVote, type SplitLine } from '../app/lib/delegation/delegate-vote'
import { readDelegationWindow, windowStatus, type DelegationWindow } from '../app/lib/delegation/delegation-window'
import { buildDelegation, buildRelay, delegationTerms } from '../app/lib/delegation/delegations'
import { FRAMEWORK } from '../app/lib/delegation/framework'
import { readOwnSplit } from '../app/lib/delegation/own-split'
import { preparePublication, resolveDelegatesTo, type PinnableDelegation } from '../app/lib/delegation/publication'
import { delegationEdges, findCarried, listPublishedBy, type PublishedContext } from '../app/lib/delegation/published-delegations'
import { questVoteEnforcerDeployment, readEntryWitness, readUsedFlags } from '../app/lib/delegation/quest-vote-enforcer'
import { planSave } from '../app/lib/delegation/relay-plan'
import { buildRevocationUserOp, buildRevokeRelayCall, preflightRevocation } from '../app/lib/delegation/revocation'
import { createDelegationClient } from '../app/lib/delegation/rpc-client'
import { delegationTypedData, signDelegation, type SignedDelegation } from '../app/lib/delegation/signing'
import { buildVotesCall, preflightCall } from '../app/lib/delegation/vote'
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
  readVotingAccountState,
  setupStep,
  type WalletCall,
} from '../app/lib/delegation/voting-account'
import { multivaultV2Abi } from '../app/lib/intuition/abi'
import { INTUITION_NETWORKS } from '../app/lib/intuition/network'
import { SUB_ACTIVITY_SIGNALS } from '../app/lib/intuition/queries'
import { findHeldScheduleTriples, planDateSchedule, timestampAtomText, utcDayEnd, utcDayStart, type GraphqlRequest } from '../app/lib/quest/schedule'

// ------------------------------------------------------------------ configuration

const DRY = process.argv.includes('--dry-run')
const NETWORK = INTUITION_NETWORKS.testnet
const CHAIN: Chain = NETWORK.chain
const CHAIN_ID = CHAIN.id
const OWS_CHAIN = `eip155:${CHAIN_ID}`
const RPC = CHAIN.rpcUrls.default.http[0]
const MV = NETWORK.multivault
const GRAPHQL = NETWORK.graphqlUrl
const PIN_API = 'https://pin.intuition.systems/v1/graphql'
const PREFIX = process.env.OWS_PREFIX ?? 'trust-testing-account'
const SLIPPAGE_BPS = 100n // the app's DEFAULT_SLIPPAGE_BPS (lib/intuition/multivault.ts, a React module)
const TODAY = new Date().toISOString().slice(0, 10)
const DAY_MS = 86_400_000

/** A quest's schedule is written in whole UTC days (ADR 0010): opens 3 days after `start`, so a start 4 days back is open now. */
const START_DAY = new Date(Date.now() - 4 * DAY_MS).toISOString().slice(0, 10)
const END_DAY = new Date(Date.now() + 5 * DAY_MS).toISOString().slice(0, 10)

/** Voting-account budgets (wei), per wallet number; the rest only receive voices. */
const BUDGET: Record<number, bigint> = {
  3: parseEther('0.03'),
  4: parseEther('0.03'),
  5: parseEther('0.01'),
  6: parseEther('0.05'),
  7: parseEther('0.01'),
  8: parseEther('0.01'),
  9: parseEther('0.04'),
  10: parseEther('0.01'),
}
/** A wallet keeps at least this on top of its budget for gas, publications and its own vote. */
const GAS_RESERVE = parseEther('0.05')
/** Own vote of the delegates: entry A 0.006, entry B 0.004 FOR. */
const OWN_VOTE = [parseEther('0.006'), parseEther('0.004')]
/** Cap per quest of the chain's first link (W3 -> W4, W4 -> W5): 0.01. */
const CAP = parseEther('0.01')

const notes = fileURLToPath(new URL('../../../docs/notes/', import.meta.url))
const STATE_FILE = `${notes}e2e-state-${TODAY}.json`
const REPORT_FILE = `${notes}e2e-testnet-${TODAY}.md`

// ------------------------------------------------------------------ results and state

type Assertion = { name: string; ok: boolean; detail: string }
type StepResult = { id: string; title: string; assertions: Assertion[]; txs: Array<{ what: string; hash: Hex }>; notes: string[]; status: 'pass' | 'fail' | 'skipped' | 'dry' }
const results: StepResult[] = []
let current: StepResult

type State = {
  done: Record<string, boolean>
  quest?: { questId: Hex; entries: Hex[]; terms: Hex[]; startDay: string; endDay: string }
  signed: Record<string, SignedDelegation>
  casts: Record<string, Hex>
  preRevocationChain?: SignedDelegation[]
  balances: Record<string, string>
  /** The results of the steps that passed, so a later run's report keeps their transactions. */
  report: Record<string, StepResult>
}
const state: State = existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, 'utf8')) as State) : { done: {}, signed: {}, casts: {}, balances: {}, report: {} } // our own file, written below
const save = () => {
  if (DRY) return
  mkdirSync(notes, { recursive: true })
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
}

const log = (line: string) => console.log(line)
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const fmt = (v: bigint) => `${formatEther(v)} tTRUST`

function assert(name: string, ok: boolean, detail = ''): void {
  current.assertions.push({ name, ok, detail })
  log(`    ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) throw new Error(`Assertion failed: ${name}${detail ? ` (${detail})` : ''}`)
}
const note = (line: string) => {
  current.notes.push(line)
  log(`    note: ${line}`)
}

async function step(id: string, title: string, body: () => Promise<void>, { skipWhenDone = true } = {}): Promise<void> {
  current = { id, title, assertions: [], txs: [], notes: [], status: DRY ? 'dry' : 'pass' }
  results.push(current)
  log(`\n== ${id}. ${title}${DRY ? ' (dry run)' : ''}`)
  if (!DRY && skipWhenDone && state.done[id]) {
    const earlier = state.report?.[id]
    if (earlier) {
      Object.assign(current, earlier, { notes: [...earlier.notes, 'done in an earlier run, skipped'] })
    } else current.status = 'skipped'
    log('   already done (state file), skipping')
    return
  }
  try {
    await body()
    if (!DRY) {
      state.done[id] = true
      current.txs = [...(state.report?.[id]?.txs ?? []), ...current.txs]
      state.report = { ...state.report, [id]: current }
      save()
    }
  } catch (error) {
    current.status = 'fail'
    current.notes.push(`FAILED: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
}

// ------------------------------------------------------------------ OWS bridge

const require = createRequire(import.meta.url)
const ows = require(`${execSync('npm root -g').toString().trim()}/@open-wallet-standard/core`) as {
  signTransaction: (w: string, chain: string, tx: string, p?: string, i?: number) => { signature: string }
  signMessage: (w: string, chain: string, msg: string, p?: string, enc?: string, i?: number) => { signature: string }
  signTypedData: (w: string, chain: string, json: string, p?: string, i?: number) => { signature: string }
  listWallets: () => Array<{ name: string; accounts: Array<{ chainId: string; address: string; derivationPath?: string }> }>
}

const with0x = (s: string): Hex => (s.startsWith('0x') ? s : `0x${s}`) as Hex // hex digits from OWS

type Signer = {
  n: number
  name: string
  address: Address
  account: LocalAccount
  wallet: WalletClient<Transport, Chain, Account>
}

function makeSigner(n: number, info: { address: Address; index: number }): Signer {
  const name = `${PREFIX}${n}`
  const { address, index } = info
  const account = toAccount({
    address,
    async signMessage({ message }) {
      if (typeof message !== 'string') throw new Error('OWS bridge: only string messages')
      return with0x(ows.signMessage(name, OWS_CHAIN, message, undefined, undefined, index).signature)
    },
    // viem's typed-data generics cannot be carried through the JSON hop: the payload is checked by recovery in the self-test
    async signTypedData(typedData) {
      const { domain, types, primaryType, message } = typedData as unknown as {
        domain: Record<string, unknown>
        types: Record<string, unknown>
        primaryType: string
        message: unknown
      }
      const json = JSON.stringify(
        { domain, types: { EIP712Domain: getTypesForEIP712Domain({ domain }), ...types }, primaryType, message },
        // OWS refuses decimal strings above 2^128 (a delegation's 256-bit salt) and odd-length hex: bigints go out as even hex
        (_k, v) => (typeof v === 'bigint' ? `0x${v.toString(16).padStart(Math.ceil(v.toString(16).length / 2) * 2, '0')}` : v),
      )
      return with0x(ows.signTypedData(name, OWS_CHAIN, json, undefined, index).signature)
    },
    async signTransaction(transaction, options) {
      const serializer = options?.serializer ?? serializeTransaction
      const unsigned = await serializer(transaction)
      const raw = ows.signTransaction(name, OWS_CHAIN, unsigned, undefined, index).signature.replace(/^0x/, '')
      const v = parseInt(raw.slice(128, 130), 16)
      const yParity = v >= 27 ? v - 27 : v
      // r || s || recovery byte, as the self-test recovers
      return serializer(transaction, { r: `0x${raw.slice(0, 64)}`, s: `0x${raw.slice(64, 128)}`, yParity, v: BigInt(yParity) })
    },
  })
  const wallet = createWalletClient({ account, chain: CHAIN, transport: http(RPC, { retryCount: 3 }) })
  return { n, name, address, account, wallet }
}

const signers = (() => {
  const wallets = ows.listWallets()
  const out: Record<number, Signer> = {}
  for (let n = 1; n <= 10; n++) {
    const found = wallets.find((w) => w.name === `${PREFIX}${n}`)
    const evm = found?.accounts.find((a) => a.chainId.startsWith('eip155:'))
    if (!found || !evm) throw new Error(`OWS wallet ${PREFIX}${n} not found`)
    // these wallets share one mnemonic: OWS signs at the account's own HD index
    const index = Number((evm.derivationPath ?? '').split('/').pop() ?? 0)
    out[n] = makeSigner(n, { address: getAddress(evm.address), index })
  }
  return out
})()
const W = (n: number) => signers[n]

/** Refuses to run if an OWS wallet would sign messages, typed data or transactions as another address. */
async function selfTest(): Promise<void> {
  for (let n = 1; n <= 10; n++) {
    const s = W(n)
    const sig = await s.account.signMessage({ message: 'quest-e2e' })
    const m = await recoverMessageAddress({ message: 'quest-e2e', signature: sig })
    const delegation = {
      delegate: W(4).address,
      delegator: s.address,
      authority: `0x${'ff'.repeat(32)}` as Hex,
      caveats: [{ enforcer: s.address, terms: '0x1234' as Hex, args: '0x' as Hex }],
      salt: `0x${'ab'.repeat(32)}` as Hex,
      signature: '0x' as Hex,
    }
    const typed = delegationTypedData(delegation, CHAIN_ID)
    const ts = await s.account.signTypedData(typed)
    const t = await recoverTypedDataAddress({ ...typed, signature: ts })
    const tx = await s.account.signTransaction({ chainId: CHAIN_ID, type: 'eip1559', to: s.address, nonce: 0, gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, value: 0n })
    const r = await recoverTransactionAddress({ serializedTransaction: tx as `0x02${string}` }) // an eip1559 serialization starts 0x02
    for (const [what, who] of [['message', m], ['typed data', t], ['transaction', r]] as const) {
      if (!isAddressEqual(who, s.address)) throw new Error(`${s.name} signs ${what} as ${who}, expected ${s.address}`)
    }
  }
  log('OWS bridge self-test: 10 wallets sign messages, typed data and transactions as their own address')
}

// ------------------------------------------------------------------ chain, indexer, pin

const client: PublicClient = createDelegationClient(CHAIN)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const manifest: unknown = JSON.parse(readFileSync(fileURLToPath(new URL('../deployments/13579.json', import.meta.url)), 'utf8'))
const deployment = questVoteEnforcerDeployment(CHAIN_ID, { [CHAIN_ID]: manifest }, { multivault: MV })
if (deployment.kind !== 'deployed') throw new Error(`QuestVoteEnforcer deployment: ${JSON.stringify(deployment)}`)
const { config, deployBlock } = deployment

const gql: GraphqlRequest = async (query, variables) => {
  const res = await fetch(GRAPHQL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) })
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`)
  const body = (await res.json()) as { data?: unknown; errors?: Array<{ message: string }> } // the indexer's envelope
  if (body.errors?.length) throw new Error(`GraphQL: ${body.errors.map((e) => e.message).join('; ')}`)
  return body.data
}

async function waitUntil<T>(what: string, probe: () => Promise<T | null | false>, timeoutMs = 240_000): Promise<T> {
  const start = Date.now()
  for (;;) {
    try {
      const value = await probe()
      if (value) return value
    } catch (error) {
      log(`    (waiting for ${what}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)})`)
    }
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`)
    await sleep(4_000)
  }
}

async function pin(thing: PinnableDelegation): Promise<string> {
  const res = await fetch(PIN_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: process.env.INTUITION_PIN_API_KEY ?? '' },
    body: JSON.stringify({
      query: 'mutation($t: PinThingInput!) { pinThing(thing: $t) { uri } }',
      variables: { t: { name: thing.name, description: thing.description, image: thing.image, url: thing.url } },
    }),
  })
  const body = (await res.json()) as { data?: { pinThing?: { uri?: string } } } // pin API envelope
  const uri = body.data?.pinThing?.uri
  if (!uri) throw new Error(`pin failed for "${thing.name}" (HTTP ${res.status})`) // the body can echo the key's context: not printed
  return uri
}

// ------------------------------------------------------------------ sending

type Sent = { hash: Hex; receipt: TransactionReceipt } | null

/** Simulates the call from the wallet (refused before anything is signed), sends it and waits; null in a dry run. */
async function send(s: Signer, call: WalletCall & { gas?: bigint }, what: string): Promise<Sent> {
  const check = await preflightCall(client, s.address, call)
  if (DRY) {
    log(`    [dry-run] ${s.name}: ${what}: simulation ${check.ok ? 'ok' : `refused (${check.reason}), expected when it depends on an earlier step`}`)
    return null
  }
  if (!check.ok) throw new Error(`${s.name}: ${what} refused before sending: ${check.message} [${check.reason}]`)
  const gas =
    call.gas ?? ((await client.estimateGas({ account: s.address, to: call.to, data: call.data, value: call.value })) * 13n) / 10n
  const hash = await s.wallet.sendTransaction({ account: s.account, chain: CHAIN, to: call.to, data: call.data, value: call.value, gas })
  const receipt = await client.waitForTransactionReceipt({ hash })
  current.txs.push({ what: `${s.name}: ${what}`, hash })
  log(`    tx ${s.name}: ${what}: ${hash}`)
  if (receipt.status !== 'success') throw new Error(`${s.name}: ${what} reverted on chain: ${hash}`)
  return { hash, receipt }
}

/** The wallet signs its voting account's user operation and sends `handleOps` itself; the outcome is read from the EntryPoint's events. */
async function runAccountOp(s: Signer, userOperation: Parameters<typeof signAccountUserOp>[1]['userOperation'], what: string): Promise<Hex | null> {
  const signed = await signAccountUserOp(s.wallet, { chainId: CHAIN_ID, userOperation })
  const sent = await send(s, buildHandleOpsCall({ userOperation: signed, beneficiary: s.address }), `handleOps (${what})`)
  if (!sent) return null
  const outcome = accountOpOutcome(sent.receipt.logs, accountUserOpHash(CHAIN_ID, signed))
  if (!outcome.ok) throw new Error(`${s.name}: ${what}: the voting account's call reverted: ${outcome.message} [${outcome.reason}]`)
  return sent.hash
}

// ------------------------------------------------------------------ on-chain helpers

const vault = { address: MV, abi: multivaultV2Abi } as const
const read = {
  curveId: async () => (await client.readContract({ ...vault, functionName: 'getBondingCurveConfig' })).defaultCurveId,
  shares: (who: Address, termId: Hex, curveId: bigint) => client.readContract({ ...vault, functionName: 'getShares', args: [who, termId, curveId] }),
  created: (id: Hex) => client.readContract({ ...vault, functionName: 'isTermCreated', args: [id] }),
}
const managerAbi = parseAbi(['function disabledDelegations(bytes32 hash) view returns (bool)'])
const isDisabled = (hash: Hex) => client.readContract({ address: FRAMEWORK.delegationManager, abi: managerAbi, functionName: 'disabledDelegations', args: [hash] })
const votingAccountOf = async (s: Signer) => (await deriveVotingAccount(CHAIN_ID, s.address)).address

async function ensureAtoms(s: Signer, datas: Hex[], what: string): Promise<Hex[]> {
  const ids = await Promise.all(datas.map((d) => client.readContract({ ...vault, functionName: 'calculateAtomId', args: [d] })))
  const exists = await Promise.all(ids.map(read.created))
  const missing = ids.map((_, i) => i).filter((i) => !exists[i])
  if (missing.length > 0) {
    const cost = await client.readContract({ ...vault, functionName: 'getAtomCost' })
    await send(
      s,
      {
        to: MV,
        data: encodeFunctionData({ abi: multivaultV2Abi, functionName: 'createAtoms', args: [missing.map((i) => datas[i]), missing.map(() => cost)] }),
        value: cost * BigInt(missing.length),
      },
      `create ${missing.length} atom(s): ${what}`,
    )
  }
  return ids
}

async function ensureTriples(s: Signer, list: Array<[Hex, Hex, Hex]>, what: string): Promise<Hex[]> {
  const ids = await Promise.all(list.map((t) => client.readContract({ ...vault, functionName: 'calculateTripleId', args: t })))
  const exists = await Promise.all(ids.map(read.created))
  const missing = ids.map((_, i) => i).filter((i) => !exists[i])
  if (missing.length > 0) {
    const cost = await client.readContract({ ...vault, functionName: 'getTripleCost' })
    await send(
      s,
      {
        to: MV,
        data: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: 'createTriples',
          args: [missing.map((i) => list[i][0]), missing.map((i) => list[i][1]), missing.map((i) => list[i][2]), missing.map(() => cost)],
        }),
        value: cost * BigInt(missing.length),
      },
      `create ${missing.length} triple(s): ${what}`,
    )
  }
  return ids
}

/** The wallet's own vote: FOR deposits on the entries, receiver = the wallet, as the app's vote page does. */
async function ownVote(s: Signer, terms: Hex[], amounts: bigint[]): Promise<void> {
  const curveId = await read.curveId()
  if ((await read.shares(s.address, terms[0], curveId)) > 0n) {
    log(`    ${s.name} already voted on this quest`)
    return
  }
  const minShares = await Promise.all(
    terms.map(async (t, i) => ((await client.readContract({ ...vault, functionName: 'previewDeposit', args: [t, curveId, amounts[i]] }))[0] * 99n) / 100n),
  )
  await send(
    s,
    {
      to: MV,
      data: encodeFunctionData({ abi: multivaultV2Abi, functionName: 'depositBatch', args: [s.address, terms, terms.map(() => curveId), amounts, minShares] }),
      value: amounts.reduce((a, b) => a + b, 0n),
    },
    `own vote ${amounts.map(fmt).join(' + ')} FOR on ${terms.length} entries`,
  )
}

// ------------------------------------------------------------------ delegation helpers

let ctx: PublishedContext

async function blockTime(): Promise<bigint> {
  return (await client.getBlock()).timestamp
}

async function signAndPublish(s: Signer, unsigned: Parameters<typeof signDelegation>[1], label: string): Promise<SignedDelegation> {
  const signed = await signDelegation(s.wallet, unsigned, CHAIN_ID)
  const plan = await preparePublication({ client, pin, multivault: MV, predicateId: ctx.predicateId, publication: { chainId: CHAIN_ID, delegation: signed } })
  if (plan.kind === 'pin-failed') throw new Error(`${label} is signed but could not be published: ${plan.reason}`)
  for (const call of plan.calls) await send(s, call, `publish ${label}`)
  state.signed[signed.hash] = signed
  save()
  return signed
}

async function revokeAll(s: Signer, delegations: SignedDelegation[], what: string): Promise<void> {
  const votingAccount = await votingAccountOf(s)
  const check = await preflightRevocation(client, { delegator: votingAccount, delegations })
  if (!check.ok) throw new Error(`${s.name}: revocation refused: ${check.message} [${check.reason}]`)
  const userOperation = await buildRevocationUserOp(client, { chainId: CHAIN_ID, votingAccount, delegations })
  await runAccountOp(s, userOperation, what)
}

type Given = CurrentDelegation & { delegation: SignedDelegation }

/** What the wallet's voting account has given and not revoked: the profile page's "My delegates". */
async function givenBy(s: Signer): Promise<Given[]> {
  const votingAccount = await votingAccountOf(s)
  const out: Given[] = []
  for (const p of await listPublishedBy(ctx, s.address)) {
    if (!p.usable || p.chain.length !== 1 || !isAddressEqual(p.chain[0].delegator, votingAccount)) continue
    const terms = delegationTerms(p.chain[0], config)
    if (!terms || out.some((g) => g.hash.toLowerCase() === p.chain[0].hash.toLowerCase())) continue
    out.push({ hash: p.chain[0].hash, delegate: getAddress(p.chain[0].delegate), domainId: terms.domainId, cap: terms.capPerQuest, delegation: p.chain[0] })
  }
  return out
}

/** Polls the indexer until `wallet` carries every one of `hashes`, each verified on chain. */
async function awaitCarried(wallet: Signer, hashes: Hex[]): Promise<void> {
  await waitUntil(`${wallet.name} to carry ${hashes.length} published voice(s)`, async () => {
    const carried = await findCarried(ctx, wallet.address)
    return hashes.every((h) => carried.some((p) => p.usable && p.chain[0].hash.toLowerCase() === h.toLowerCase()))
  })
}

type SaveOutcome = { noop: boolean; signedDelegations: SignedDelegation[]; signedRelays: SignedDelegation[]; skipped: Array<{ hash: Hex; reason: string; delegate: Address }>; revoked: Hex[] }

/**
 * `useMyDelegations.save` without the UI: revokes the changed delegations (one
 * user operation) and relays (one transaction each), signs and publishes the
 * new ones, and passes on every carried voice at the same split (ADR 0017).
 */
async function saveDelegates(s: Signer, rows: Array<{ delegate: Address; percent: number }>, total: bigint): Promise<SaveOutcome> {
  const given = await givenBy(s)
  const delegateRows: DelegateRow[] = rows.map((r) => ({
    delegate: r.delegate,
    percent: r.percent,
    domainId: config.collectionId,
    current: given.find((g) => isAddressEqual(g.delegate, r.delegate) && g.domainId.toLowerCase() === config.collectionId.toLowerCase())?.hash,
  }))
  const own = planDelegateChanges({ total, rows: delegateRows, current: given })
  if (own.kind === 'invalid') throw new Error(own.reason)
  const published = await listPublishedBy(ctx, s.address)
  const voices: CarriedVoice[] = await readCarriedVoices(ctx, client, s.address, await blockTime())
  const relays: SignedRelay[] = liveRelaysOf(published, s.address, config)
  const plan = planSave({ total, rows: delegateRows, current: given, voices, relays })
  if (plan.kind === 'invalid') throw new Error(plan.reason)
  const outcome: SaveOutcome = { noop: false, signedDelegations: [], signedRelays: [], skipped: plan.skipped, revoked: [] }
  log(
    `    ${s.name} save: revoke ${plan.revoke.length} delegation(s), sign ${plan.sign.length}, revoke ${plan.revokeRelays.length} relay(s), sign ${plan.signRelays.length}, skipped ${plan.skipped.map((k) => `${short(k.hash)}:${k.reason}`).join(',') || 'none'}`,
  )
  if (plan.signatures === 0 && plan.transactions === 0) return { ...outcome, noop: true }

  const account = await deriveVotingAccount(CHAIN_ID, s.address)
  if (own.sign.length > 0) {
    const accountState = await readVotingAccountState(client, { wallet: s.address, votingAccount: account.address, multivault: MV, fromBlock: deployBlock })
    if (setupStep(accountState) !== 'ready') throw new Error('Set up and fund the voting account before signing a delegation')
    const edges = await delegationEdges(ctx)
    for (const { delegate } of own.sign) {
      const cycle = findCycle(edges, { from: s.address, to: delegate })
      if (cycle.cycle) throw new Error(`This delegation would close a loop: ${cycle.path.join(' -> ')}`)
    }
  }
  if (plan.revoke.length > 0) {
    await revokeAll(s, plan.revoke.map((d) => d.delegation), 'revoke changed delegations')
    outcome.revoked.push(...plan.revoke.map((d) => d.hash))
  }
  for (const { delegate, domainId, cap } of plan.sign) {
    const unsigned = buildDelegation({ config, ownerVotingAccount: account.address, ownerWallet: s.address, delegateWallet: delegate, domainId, capPerQuest: cap })
    outcome.signedDelegations.push(await signAndPublish(s, unsigned, `delegation ${short(s.address)} -> ${short(delegate)} cap ${fmt(cap)}`))
  }
  for (const { relay } of plan.revokeRelays) {
    await send(s, buildRevokeRelayCall({ carrierWallet: s.address, relay }), `revoke relay ${short(relay.hash)}`)
    outcome.revoked.push(relay.hash)
  }
  for (const { parent, delegate, domainId, cap } of plan.signRelays) {
    const voice = voices.find((v) => v.hash.toLowerCase() === parent.toLowerCase())
    if (!voice) throw new Error(`The voice ${parent} is no longer carried`)
    const unsigned = buildRelay({ config, parent: voice.leaf, carrierWallet: s.address, nextWallet: delegate, domainId, capPerQuest: cap })
    outcome.signedRelays.push(await signAndPublish(s, unsigned, `relay of ${short(voice.owner)}'s voice ${short(s.address)} -> ${short(delegate)} cap ${fmt(cap)}`))
  }
  return outcome
}

type QuestInfo = NonNullable<State['quest']>

/** The delegate's vote for what it carries, as `useDelegateVote` plans it. */
async function planCast(s: Signer, quest: QuestInfo, window: DelegationWindow): Promise<DelegateVote> {
  const carried = (await findCarried(ctx, s.address)).flatMap((p) => (p.usable && !isAddressEqual(p.owner, s.address) ? [{ chain: p.chain, owner: p.owner }] : []))
  const curveId = await read.curveId()
  const own: SplitLine[] = await readOwnSplit(client, { multivault: MV, wallet: s.address, curveId, terms: quest.terms })
  const witness = own.length > 0 ? await readEntryWitness(client, { multivault: MV, termIds: own.map((l) => l.termId) }) : null
  const entryOf = witness?.kind === 'ok' ? witness.entryOf : () => undefined
  return planDelegateVote(client, {
    config,
    wallet: s.address,
    slippageBps: SLIPPAGE_BPS,
    deposits: own.filter((l) => entryOf(l.termId)),
    questId: quest.questId,
    entryOf,
    window,
    now: await blockTime(),
    carried,
  })
}

const redeemedAbi = parseAbi([
  'struct Caveat { address enforcer; bytes terms; bytes args; }',
  'struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }',
  'event RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, Delegation delegation)',
])

function redeemedEvents(receipt: TransactionReceipt) {
  return receipt.logs.flatMap((l) => {
    if (!isAddressEqual(l.address, FRAMEWORK.delegationManager)) return []
    try {
      const e = decodeEventLog({ abi: redeemedAbi, data: l.data, topics: l.topics })
      return e.eventName === 'RedeemedDelegation' ? [e.args] : []
    } catch {
      return [] // another DelegationManager event
    }
  })
}

// ------------------------------------------------------------------ the scenario

async function questWindow(quest: QuestInfo): Promise<DelegationWindow> {
  const start = utcDayStart(quest.startDay)
  const end = utcDayEnd(quest.endDay)
  const admin = W(1).address
  // the witnesses are known (this script wrote them): the window is still verified on chain, as the app does
  return readDelegationWindow(client, {
    config,
    questId: quest.questId,
    candidates: {
      startsOn: [{ timestamp: timestampAtomText(start), admin, seconds: start }],
      endsOn: [{ timestamp: timestampAtomText(end), admin, seconds: end }],
    },
  })
}

async function step0(): Promise<QuestInfo> {
  const admin = W(1)
  const base = 'https://github.com/intuition-box/Quest'
  const things: PinnableDelegation[] = [
    { name: 'Delegation E2E test quest', description: 'Test quest of the delegation end-to-end script (testnet only). Not a real quest.', image: '', url: base },
    { name: 'E2E test entry A', description: 'Entry A of the delegation end-to-end test quest.', image: '', url: base },
    { name: 'E2E test entry B', description: 'Entry B of the delegation end-to-end test quest.', image: '', url: base },
  ]
  const [questUri, aUri, bUri] = await Promise.all(things.map(pin))
  const [questId] = await ensureAtoms(admin, [stringToHex(questUri)], 'test quest')
  const entryAtoms = await ensureAtoms(W(2), [stringToHex(aUri), stringToHex(bUri)], 'test entries A, B')
  await ensureTriples(admin, [[questId, config.bestOfId, config.collectionId]], 'test quest best of Intuition.box Quest')
  const entries = await ensureTriples(W(2), entryAtoms.map((e) => [e, config.bestOfId, questId] as [Hex, Hex, Hex]), 'entries best of the test quest')
  const counters = await Promise.all(entries.map((t) => client.readContract({ ...vault, functionName: 'getCounterIdFromTripleId', args: [t] })))
  const quest: QuestInfo = state.quest ?? { questId, entries, terms: [...entries, ...counters], startDay: START_DAY, endDay: END_DAY }
  if (state.quest && state.quest.questId.toLowerCase() !== questId.toLowerCase()) throw new Error('The state file names another quest')

  // scheduled as seed-testnet.ts does: timestamp atoms, schedule triples, the admin's FOR stake
  let window = await questWindow(quest)
  if (window.kind !== 'scheduled') {
    const curveId = await read.curveId()
    const previous = await findHeldScheduleTriples(gql, { questId, predicateIds: [config.startsOnId, config.endsOnId], admin: admin.address }).catch(() => [])
    const plan = await planDateSchedule(client, {
      multivault: MV,
      questId,
      admin: admin.address,
      startsOnId: config.startsOnId,
      endsOnId: config.endsOnId,
      startDay: quest.startDay,
      endDay: quest.endDay,
      previous,
    })
    await ensureAtoms(admin, plan.atoms.map((t) => stringToHex(t)), 'timestamp atoms')
    await ensureTriples(admin, plan.create.map((t) => [t.subjectId, t.predicateId, t.objectId] as [Hex, Hex, Hex]), 'schedule triples')
    if (plan.stakes.length > 0 && !DRY) {
      const minShares = await Promise.all(plan.stakes.map(async (t) => ((await client.readContract({ ...vault, functionName: 'previewDeposit', args: [t, curveId, plan.stake] }))[0] * 99n) / 100n))
      await send(
        admin,
        {
          to: MV,
          data: encodeFunctionData({ abi: multivaultV2Abi, functionName: 'depositBatch', args: [admin.address, plan.stakes, plan.stakes.map(() => curveId), plan.stakes.map(() => plan.stake), minShares] }),
          value: plan.stake * BigInt(plan.stakes.length),
        },
        'admin holds the schedule (FOR deposits)',
      )
    }
    window = await questWindow(quest)
  }
  if (DRY && window.kind !== 'scheduled') {
    note(`not scheduled yet: would schedule ${quest.startDay} 00:00:00 -> ${quest.endDay} 23:59:59 UTC`)
    return quest
  }
  assert('the test quest is scheduled with admin-held timestamp atoms', window.kind === 'scheduled')
  if (window.kind !== 'scheduled') return quest
  const now = await blockTime()
  assert('the delegation window is open now', windowStatus(window, now) === 'open', `opens ${new Date(Number(window.opensAt) * 1000).toISOString()}, closes ${new Date(Number(window.closesAt) * 1000).toISOString()}`)
  note(`test quest term id: ${questId}; entries ${entries.join(', ')}`)
  state.quest = quest
  save()
  return quest
}

async function ensurePredicate(): Promise<void> {
  let predicate = await resolveDelegatesTo(gql)
  if (predicate.kind === 'predicate-missing') {
    note('the "delegates to" predicate does not exist on testnet: created by the admin (it is a placeholder label, plan open point 1)')
    const uri = await pin({ name: predicate.label, description: '', image: '', url: '' })
    await ensureAtoms(W(1), [stringToHex(uri)], '"delegates to" predicate')
    if (DRY) return
    predicate = await waitUntil('the indexer to know the "delegates to" predicate', async () => {
      const found = await resolveDelegatesTo(gql)
      return found.kind === 'found' ? found : null
    })
  }
  if (predicate.kind !== 'found') return
  ctx = { gql, client, config, predicateId: predicate.predicateId }
  note(`"delegates to" predicate: ${predicate.predicateId}`)
}

async function step1(): Promise<void> {
  const curveHolder = W(1)
  for (let n = 3; n <= 10; n++) {
    const s = W(n)
    const balance = await client.getBalance({ address: s.address })
    state.balances[s.name] = formatEther(balance)
    const need = BUDGET[n] + GAS_RESERVE
    log(`  ${s.name} ${s.address}: balance ${fmt(balance)}`)
    if (balance < need) {
      await send(curveHolder, { to: s.address, value: need - balance }, `top up ${s.name} by ${fmt(need - balance)} for gas`)
    }
    const account = await deriveVotingAccount(CHAIN_ID, s.address)
    let accountState = await readVotingAccountState(client, { wallet: s.address, votingAccount: account.address, multivault: MV, fromBlock: deployBlock })
    for (let guard = 0; guard < 4 && setupStep(accountState) !== 'ready'; guard++) {
      const next = setupStep(accountState)
      if (next === 'deploy') await send(s, buildDeployCall(account), 'deploy voting account')
      else if (next === 'approve') await send(s, buildApproveCall(MV, account.address), 'approve(votingAccount, DEPOSIT)')
      else await send(s, buildFundCall(account.address, BUDGET[n]), `fund voting account with ${fmt(BUDGET[n])}`)
      if (DRY) break
      accountState = await readVotingAccountState(client, { wallet: s.address, votingAccount: account.address, multivault: MV, fromBlock: deployBlock })
    }
    if (DRY) continue
    assert(`${s.name}: voting account ${short(account.address)} deployed`, accountState.deployed)
    assert(`${s.name}: approved for DEPOSIT only`, accountState.approval === 'deposit', `approval ${accountState.approval}`)
    assert(`${s.name}: funded`, accountState.balance > 0n, fmt(accountState.balance))
  }
}

async function step2(quest: QuestInfo, window: DelegationWindow): Promise<void> {
  const [w3, w4, w5] = [W(3), W(4), W(5)]
  const curveId = await read.curveId()
  const entryTerms = quest.entries
  await ownVote(w5, entryTerms, OWN_VOTE)

  // W3 -> W4
  const w3Out = await saveDelegates(w3, [{ delegate: w4.address, percent: 100 }], CAP)
  const w3Delegation = w3Out.signedDelegations[0] ?? (await givenBy(w3))[0]?.delegation
  assert('W3 delegation to W4 published', !!w3Delegation, w3Delegation ? short(w3Delegation.hash) : '')
  await awaitCarried(w4, [w3Delegation.hash])

  // W4 saves its delegates (W5, 100 %): its own voice, and the relay of W3's voice (ADR 0017)
  const w4Out = await saveDelegates(w4, [{ delegate: w5.address, percent: 100 }], CAP)
  const relay = w4Out.signedRelays[0] ?? liveRelaysOf(await listPublishedBy(ctx, w4.address), w4.address, config)[0]?.relay
  assert('W4 signed the relay of W3\'s voice to W5 (ADR 0017)', !!relay && isAddressEqual(relay.delegator, w4.address) && relay.authority.toLowerCase() === w3Delegation.hash.toLowerCase(), relay ? short(relay.hash) : '')
  const w4Delegation = w4Out.signedDelegations[0] ?? (await givenBy(w4))[0].delegation
  await awaitCarried(w5, [relay.hash, w4Delegation.hash])

  // W5 casts for its delegators in one redeemDelegations
  const plan = await planCast(w5, quest, window)
  log(`    W5 plan: ${plan.casts.length} cast(s), not cast: ${plan.notCast.map((n) => `${short(n.owner)}:${n.reason}`).join(', ') || 'none'}`)
  assert('W5 can cast W3\'s voice (through the relay)', plan.casts.some((c) => isAddressEqual(c.owner, w3.address) && c.chain.length === 2))
  assert('W5 can cast W4\'s own voice', plan.casts.some((c) => isAddressEqual(c.owner, w4.address) && c.chain.length === 1))
  if (!plan.call) throw new Error('No call to cast')
  const sent = await send(w5, plan.call, 'redeemDelegations for W3 and W4')
  if (!sent) return
  state.casts.step2 = sent.hash
  save()

  const terms = quest.entries
  const shares3 = await Promise.all(terms.map((t) => read.shares(w3.address, t, curveId)))
  const sharesVa3 = await Promise.all(terms.map(async (t) => read.shares(await votingAccountOf(w3), t, curveId)))
  assert('W3\'s position lands on W3\'s wallet', shares3.some((x) => x > 0n), `shares ${shares3.join(', ')}`)
  assert('nothing sits on W3\'s voting account', sharesVa3.every((x) => x === 0n))
  const shares4 = await Promise.all(terms.map((t) => read.shares(w4.address, t, curveId)))
  assert('W4\'s own voice also landed on W4\'s wallet', shares4.some((x) => x > 0n), `shares ${shares4.join(', ')}`)
  const events = redeemedEvents(sent.receipt)
  const w3Va = await votingAccountOf(w3)
  const w3Event = events.find((e) => isAddressEqual(e.rootDelegator, w3Va))
  assert('RedeemedDelegation names W3\'s voting account as root and W5 as redeemer', !!w3Event && isAddressEqual(w3Event.redeemer, w5.address))
  assert(
    'RedeemedDelegation shows the chain: the leaf is W4 -> W5 with W3\'s delegation as authority',
    !!w3Event && isAddressEqual(w3Event.delegation.delegator, w4.address) && isAddressEqual(w3Event.delegation.delegate, w5.address) && w3Event.delegation.authority.toLowerCase() === w3Delegation.hash.toLowerCase(),
  )
  const flags = await readUsedFlags(client, { config, questId: quest.questId, hashes: [relay.hash.toLowerCase() as Hex, w3Delegation.hash.toLowerCase() as Hex] }) // lowercased hex
  assert('both links of W3\'s chain are used on this quest', Object.values(flags).every(Boolean))

  // W4 now sees W3's voice as used
  const w4View = await planDelegateVote(client, {
    config, wallet: w4.address, slippageBps: SLIPPAGE_BPS, deposits: [], questId: quest.questId, entryOf: () => undefined, window, now: await blockTime(),
    carried: [{ chain: [w3Delegation], owner: w3.address }],
  })
  assert('W4 sees W3\'s voice as used on this quest and cannot cast it', w4View.notCast.some((n) => isAddressEqual(n.owner, w3.address) && n.reason === 'used') && !w4View.call, w4View.notCast.map((n) => n.reason).join(','))
}

async function step3(quest: QuestInfo, window: DelegationWindow): Promise<void> {
  const [w6, w7, w8] = [W(6), W(7), W(8)]
  const curveId = await read.curveId()
  const out = await saveDelegates(w6, [{ delegate: w7.address, percent: 50 }, { delegate: w8.address, percent: 50 }], CAP * 2n)
  const given = await givenBy(w6)
  const toW7 = out.signedDelegations.find((d) => isAddressEqual(d.delegate, w7.address)) ?? given.find((g) => isAddressEqual(g.delegate, w7.address))?.delegation
  const toW8 = out.signedDelegations.find((d) => isAddressEqual(d.delegate, w8.address)) ?? given.find((g) => isAddressEqual(g.delegate, w8.address))?.delegation
  assert('W6 published delegations to W7 and W8', !!toW7 && !!toW8)
  if (!toW7 || !toW8) return
  await awaitCarried(w7, [toW7.hash])
  await awaitCarried(w8, [toW8.hash])
  state.preRevocationChain = [toW8]
  save()

  await revokeAll(w6, [toW8], 'W6 revokes its delegation to W8')
  assert('W6\'s delegation to W8 is disabled on chain', await isDisabled(toW8.hash))

  await ownVote(w7, quest.entries, OWN_VOTE)
  const plan7 = await planCast(w7, quest, window)
  log(`    W7 plan: ${plan7.casts.length} cast(s), not cast: ${plan7.notCast.map((n) => `${short(n.owner)}:${n.reason}`).join(', ') || 'none'}`)
  assert('W7 can cast W6\'s voice', plan7.casts.some((c) => isAddressEqual(c.owner, w6.address)))
  if (!plan7.call) throw new Error('No call to cast')
  const sent = await send(w7, plan7.call, 'redeemDelegations for W6')
  if (sent) {
    state.casts.step3 = sent.hash
    save()
    const shares6 = await Promise.all(quest.entries.map((t) => read.shares(w6.address, t, curveId)))
    assert('W7\'s cast succeeded and W6\'s position landed on W6\'s wallet', shares6.some((x) => x > 0n), `shares ${shares6.join(', ')}`)
  }

  await ownVote(w8, quest.entries, OWN_VOTE)
  const carried8 = await findCarried(ctx, w8.address)
  const offered = carried8.some((p) => p.usable && isAddressEqual(p.owner, w6.address))
  assert('W8 is not offered W6\'s voice any more', !offered, carried8.map((p) => (p.usable ? 'usable' : `fault:${p.fault.kind}`)).join(','))
  const revokedRow = carried8.find((p) => !p.usable && p.fault.kind === 'chain' && p.fault.fault.kind === 'disabled')
  assert('the revoked publication is reported as a disabled link', !!revokedRow)
  const plan8 = await planDelegateVote(client, {
    config, wallet: w8.address, slippageBps: SLIPPAGE_BPS, deposits: [{ termId: quest.entries[0], assets: parseEther('0.001') }], questId: quest.questId,
    entryOf: (t) => (t.toLowerCase() === quest.entries[0].toLowerCase() ? quest.entries[0] : undefined), window, now: await blockTime(),
    carried: [{ chain: [toW8], owner: w6.address }],
  })
  assert('planning W8\'s cast of the revoked voice says revoked and builds no call', plan8.notCast.some((n) => n.reason === 'revoked') && !plan8.call, plan8.notCast.map((n) => n.reason).join(','))
  // forced anyway: the DelegationManager must refuse it
  const forced = buildVotesCall({
    multivault: MV, curveId,
    voices: [{ chain: [toW8], wallet: w6.address, deposits: [{ termId: quest.entries[0], assets: parseEther('0.001'), minShares: 0n }] }],
    quest: { config, questId: quest.questId, entryOf: () => quest.entries[0], startsOn: window.kind === 'scheduled' ? window.startsOn : { timestamp: '0', admin: w6.address }, endsOn: window.kind === 'scheduled' ? window.endsOn : { timestamp: '0', admin: w6.address } },
  })
  const refused = await preflightCall(client, w8.address, forced)
  assert('a forced redemption of the revoked delegation is refused on chain', !refused.ok && /disabled/i.test(`${refused.reason} ${refused.message}`), refused.ok ? 'not refused' : `${refused.reason}`)
}

async function step4(): Promise<void> {
  const [w7, w8, w9] = [W(7), W(8), W(9)]
  const first = await saveDelegates(w9, [{ delegate: w7.address, percent: 70 }, { delegate: w8.address, percent: 30 }], CAP * 2n)
  const initial = first.signedDelegations.length > 0 ? first.signedDelegations : (await givenBy(w9)).map((g) => g.delegation)
  assert('W9 delegated 70 % to W7 and 30 % to W8', initial.length === 2, initial.map((d) => short(d.hash)).join(','))
  await awaitCarried(w7, initial.filter((d) => isAddressEqual(d.delegate, w7.address)).map((d) => d.hash))
  await awaitCarried(w8, initial.filter((d) => isAddressEqual(d.delegate, w8.address)).map((d) => d.hash))

  const second = await saveDelegates(w9, [{ delegate: w7.address, percent: 50 }, { delegate: w8.address, percent: 50 }], CAP * 2n)
  assert('saving 50/50 revoked both changed delegations', second.revoked.length === 2, `${second.revoked.length}`)
  for (const hash of second.revoked) assert(`old delegation ${short(hash)} is disabled on chain`, await isDisabled(hash))
  assert('saving 50/50 signed and published two new delegations', second.signedDelegations.length === 2)
  const live = await waitUntil('W9\'s two new delegations to be listed', async () => {
    const g = await givenBy(W(9))
    return g.length === 2 && g.every((d) => d.cap === CAP) ? g : null
  })
  assert('W9\'s live delegations are 0.01 each (50/50 of 0.02)', live.every((d) => d.cap === CAP) && live.every((d) => !second.revoked.includes(d.hash)))
}

async function step5(): Promise<void> {
  const [w4, w5, w6, w10] = [W(4), W(5), W(6), W(10)]
  const trap = await saveDelegates(w10, [{ delegate: w4.address, percent: 100 }], 1n)
  const trapDelegation = trap.signedDelegations[0] ?? (await givenBy(w10))[0]?.delegation
  assert('W10 published a 1-wei voice to W4', !!trapDelegation && delegationTerms(trapDelegation, config)?.capPerQuest === 1n)
  await awaitCarried(w4, [trapDelegation.hash])

  const given = await givenBy(w4)
  const total = given.reduce((sum, g) => sum + g.cap, 0n)
  const saved = await saveDelegates(w4, [{ delegate: w5.address, percent: 50 }, { delegate: w6.address, percent: 50 }], total)
  assert('W4\'s save went through', !saved.noop)
  const skipped = saved.skipped.find((k) => k.hash.toLowerCase() === trapDelegation.hash.toLowerCase())
  assert('the 1-wei voice is skipped with the zero-cap reason', skipped?.reason === 'zero-cap', saved.skipped.map((k) => `${short(k.hash)}:${k.reason}`).join(','))
  assert('W3\'s voice was passed on at the new split (two relays signed)', saved.signedRelays.length === 2, `${saved.signedRelays.length}`)
}

async function step6(): Promise<void> {
  const w6 = W(6)
  const amount = parseEther('0.01')
  const votingAccount = await votingAccountOf(w6)
  const [vaBefore, walletBefore] = await Promise.all([client.getBalance({ address: votingAccount }), client.getBalance({ address: w6.address })])
  const check = await preflightCall(client, votingAccount, { to: w6.address, value: amount })
  assert('the withdrawal passes its preflight', check.ok, check.ok ? '' : check.reason)
  const userOperation = await buildWithdrawBudgetUserOp(client, { chainId: CHAIN_ID, votingAccount, wallet: w6.address, amount })
  const hash = await runAccountOp(w6, userOperation, 'W6 withdraws part of its budget')
  if (!hash) return
  const [vaAfter, walletAfter, receipt] = await Promise.all([client.getBalance({ address: votingAccount }), client.getBalance({ address: w6.address }), client.getTransactionReceipt({ hash })])
  const fee = receipt.gasUsed * receipt.effectiveGasPrice
  assert('the voting account balance dropped by the amount', vaBefore - vaAfter === amount, `${fmt(vaBefore)} -> ${fmt(vaAfter)}`)
  assert('the wallet received it (net of its own gas)', walletAfter - walletBefore > 0n && walletAfter - walletBefore <= amount, `${fmt(walletBefore)} -> ${fmt(walletAfter)}, gas ${fmt(fee)}`)
}

const SIGNALS = SUB_ACTIVITY_SIGNALS.replace('subscription ActivitySignals', 'query ActivitySignals') // the feed's subscription, run once as a query

async function step7(): Promise<void> {
  const w3 = W(3)
  const w5 = W(5)
  const hashes = [state.casts.step2, state.casts.step3].filter((h): h is Hex => !!h)
  assert('the cast transactions are recorded', hashes.length === 2, hashes.join(','))
  const signals = await waitUntil('the indexer to know the cast signals', async () => {
    const data = (await gql(SIGNALS, { where: { transaction_hash: { _in: hashes.map((h) => h.toLowerCase()) } }, limit: 100 })) as { signals: DelegatedSignal[] }
    return data.signals.some((s) => s.transaction_hash.toLowerCase() === hashes[0].toLowerCase()) ? data.signals : null
  })
  const events = signals.map((s) => ({ delegated: isDelegated(s), txHash: s.transaction_hash }))
  const redeemers = await readRedeemers(client, delegatedTxHashes(events))
  const rows = signals.map((s) => ({ owner: signalAccount(s)?.id ?? '', delegated: isDelegated(s), by: redeemers[s.transaction_hash.toLowerCase()] ?? null, tx: s.transaction_hash }))
  for (const r of rows) note(`signal in ${short(r.tx)}: reads as ${short(r.owner)}${r.delegated ? `, cast by ${r.by ? short(r.by) : '?'}` : ' (direct)'}`)
  const w3Row = rows.find((r) => r.delegated && r.owner.toLowerCase() === w3.address.toLowerCase())
  assert('W3\'s delegated vote reads as W3\'s', !!w3Row)
  assert('and it was cast by W5', !!w3Row?.by && isAddressEqual(w3Row.by, w5.address), w3Row?.by ?? 'no redeemer')
}

// ------------------------------------------------------------------ report

function report(failure: unknown): void {
  const lines: string[] = [
    `# Delegation end-to-end test on testnet 13579, ${TODAY}`,
    '',
    `Script: apps/quest/scripts/e2e-testnet.ts${DRY ? ' (dry run)' : ''}. Enforcer ${config.enforcer}, MultiVault ${MV}, DelegationManager ${FRAMEWORK.delegationManager}.`,
    '',
  ]
  if (state.quest) lines.push(`Test quest: term id ${state.quest.questId}, entries ${state.quest.entries.join(', ')}, scheduled ${state.quest.startDay} -> ${state.quest.endDay} (UTC days).`, '')
  if (Object.keys(state.balances).length) lines.push('Balances before funding: ' + Object.entries(state.balances).map(([k, v]) => `${k.replace(PREFIX, 'W')} ${v}`).join(', '), '')
  for (const r of results) {
    lines.push(`## ${r.id}. ${r.title}: ${r.status.toUpperCase()}`, '')
    for (const a of r.assertions) lines.push(`- ${a.ok ? 'PASS' : 'FAIL'} ${a.name}${a.detail ? ` (${a.detail})` : ''}`)
    for (const n of r.notes) lines.push(`- note: ${n}`)
    for (const t of r.txs) lines.push(`- tx ${t.what}: ${t.hash}`)
    lines.push('')
  }
  if (failure) lines.push('## Failure', '', String(failure instanceof Error ? failure.message : failure), '')
  if (!DRY) {
    mkdirSync(notes, { recursive: true })
    writeFileSync(REPORT_FILE, lines.join('\n'))
    log(`\nreport: ${REPORT_FILE}`)
  }
}

async function main(): Promise<void> {
  log(`Delegation e2e on testnet ${CHAIN_ID}${DRY ? ' (dry run)' : ''}; admin ${W(1).address}; quest days ${START_DAY} -> ${END_DAY}`)
  if (!process.env.INTUITION_PIN_API_KEY) throw new Error('INTUITION_PIN_API_KEY is not set')
  await selfTest()
  let quest: QuestInfo | undefined
  let window: DelegationWindow = { kind: 'unscheduled' }
  await step('0', 'Test quest with an open delegation window', async () => {
    quest = await step0()
  }, { skipWhenDone: false })
  await ensurePredicate()
  await step('1', 'Voting accounts of wallets 3..10: deployed, approved DEPOSIT, funded', step1, { skipWhenDone: false })
  if (!quest || DRY) {
    for (const [id, title] of [
      ['2', 'Chain W3 -> W4 -> W5'],
      ['3', 'Direct delegation and revocation'],
      ['4', 'Edit 70/30 -> 50/50'],
      ['5', 'Trap voice (1 wei)'],
      ['6', 'Budget withdrawal'],
      ['7', 'Feed attribution'],
    ]) results.push({ id, title, assertions: [], txs: [], notes: ['dry run: depends on state the earlier steps create; nothing simulated'], status: 'dry' })
    return
  }
  const q = quest
  window = await questWindow(q)
  await step('2', 'Chain W3 -> W4 -> W5: W5 casts W3\'s voice relayed by W4', () => step2(q, window))
  await step('3', 'Direct delegation and revocation (W6 -> W7, W8)', () => step3(q, window))
  await step('4', 'Edit: W9 70/30 -> 50/50', step4)
  await step('5', 'Trap voice: 1-wei cap from W10 to W4, W4 saves again', step5)
  await step('6', 'Budget: W6 withdraws part of its voting account', step6)
  await step('7', 'Feed attribution: indexer signals and delegated-votes.ts', step7, { skipWhenDone: false })
}

let failure: unknown = null
try {
  await main()
} catch (error) {
  failure = error
  console.error(`\nSTOPPED: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
report(failure)
