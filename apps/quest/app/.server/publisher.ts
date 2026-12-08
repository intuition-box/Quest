import { createRequire } from 'node:module'

import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { FRAMEWORK } from '@lib/delegation/framework'
import { decodePublication, preparePublication, resolveDelegatesTo, type PublishPart } from '@lib/delegation/publication'
import {
  checkPublication,
  publicationSigner,
  type PublicationFault,
  type PublishedContext,
} from '@lib/delegation/published-delegations'
import { multivaultV2Abi } from '@lib/intuition/abi'
import { gqlRequest } from '@lib/intuition/graphql'
import { INTUITION } from '@lib/intuition/network'
import {
  encodeFunctionData,
  formatEther,
  getAddress,
  isHex,
  parseAbi,
  parseEther,
  serializeTransaction,
  size,
  type Address,
  type Hex,
} from 'viem'

import { pinThing } from './pin'
import { publicClient } from './viem'

/**
 * The Quest publisher (ADR 0027): the server shares signed delegations and
 * relays on the graph with its own wallet, so the owner only signs. Its key
 * stays in an Open Wallet Standard vault; the server holds an OWS API key
 * scoped to that wallet and to the Intuition chain, never the key itself.
 *
 * - QUEST_PUBLISHER_WALLET: the OWS wallet's name (testnet: trust-testing-account11)
 * - QUEST_PUBLISHER_OWS_TOKEN: the OWS API key's token, scoped to that wallet
 * - OWS_VAULT_PATH: optional, the vault's folder (default ~/.ows)
 *
 * It publishes only what it verified on chain, holds a small position on each
 * triple it creates (what "it stands behind it" means to the readers), and
 * withdraws that position once the delegation is disabled.
 */

type Ows = {
  getWallet(name: string, vaultPath?: string | null): { id: string; name: string; accounts: Array<{ chainId: string; address: string }> }
  signAndSend(
    wallet: string,
    chain: string,
    txHex: string,
    passphrase?: string | null,
    index?: number | null,
    rpcUrl?: string | null,
    vaultPath?: string | null,
  ): { txHash: string }
}

export class PublisherError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** Below this balance the publisher refuses: the app falls back to the owner's wallet. */
const MIN_BALANCE = parseEther('0.05')

const CAIP2 = `eip155:${INTUITION.chain.id}`

/** The OWS bindings, loaded on first use: a native module the browser bundle never sees. */
let ows: Ows | null = null
function loadOws(): Ows {
  ows ??= createRequire(import.meta.url)('@open-wallet-standard/core') as Ows
  return ows
}

/** The deployment this server publishes for, and the wallet the manifest names as its publisher. */
function deployment() {
  const d = loadQuestVoteEnforcer(INTUITION.chain.id, INTUITION.multivault)
  if (d.kind !== 'deployed') throw new PublisherError('QuestVoteEnforcer is not deployed on this network.', 503)
  if (!d.publisher) throw new PublisherError('This network has no Quest publisher.', 503)
  return { config: d.config, publisher: d.publisher }
}

type Signer = { wallet: string; token: string | null; vaultPath: string | null; address: Address }

/** The OWS wallet the server signs with: configured, and the one the manifest names. */
function signer(publisher: Address): Signer {
  const wallet = process.env.QUEST_PUBLISHER_WALLET
  if (!wallet) throw new PublisherError('The Quest publisher is not configured on this server.', 503)
  const vaultPath = process.env.OWS_VAULT_PATH || null
  let info: ReturnType<Ows['getWallet']>
  try {
    info = loadOws().getWallet(wallet, vaultPath)
  } catch (e) {
    console.error('[publisher] OWS wallet unavailable', e instanceof Error ? e.message : e)
    throw new PublisherError('The Quest publisher’s wallet is unavailable.', 503)
  }
  const account = info.accounts.find((a) => a.chainId.startsWith('eip155:'))
  if (!account || getAddress(account.address) !== getAddress(publisher)) {
    console.error('[publisher] the OWS wallet is not the manifest’s publisher', account?.address, publisher)
    throw new PublisherError('The Quest publisher’s wallet does not match this deployment.', 503)
  }
  return { wallet, token: process.env.QUEST_PUBLISHER_OWS_TOKEN || null, vaultPath, address: getAddress(account.address) }
}

/** One transaction at a time: the wallet's nonces stay in order across requests. */
let queue: Promise<unknown> = Promise.resolve()
function serialized<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run)
  queue = next.catch(() => undefined)
  return next
}

type Call = { to: Address; data?: Hex; value: bigint }

/** Signs `call` through OWS, broadcasts it and waits for its receipt; throws on a revert. */
function send(s: Signer, call: Call): Promise<Hex> {
  return serialized(async () => {
    const [nonce, gas, fees] = await Promise.all([
      publicClient.getTransactionCount({ address: s.address, blockTag: 'pending' }),
      publicClient.estimateGas({ account: s.address, ...call }),
      publicClient.estimateFeesPerGas(),
    ])
    const tx = serializeTransaction({
      chainId: INTUITION.chain.id,
      type: 'eip1559',
      ...call,
      nonce,
      gas: (gas * 12n) / 10n,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    })
    const rpc = INTUITION.chain.rpcUrls.default.http[0]
    const { txHash } = loadOws().signAndSend(s.wallet, CAIP2, tx, s.token, null, rpc, s.vaultPath)
    const hash = txHash as Hex
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new PublisherError(`The publisher’s transaction ${hash} reverted.`, 502)
    return hash
  })
}

async function readContext(publisher: Address): Promise<PublishedContext> {
  const { config } = deployment()
  const predicate = await resolveDelegatesTo((q, v) => gqlRequest(q, v))
  if (predicate.kind === 'predicate-missing') {
    throw new PublisherError(`No “${predicate.label}” predicate on this network: delegations cannot be published yet.`, 503)
  }
  return { gql: (q, v) => gqlRequest(q, v), client: publicClient, config, predicateId: predicate.predicateId, publisher }
}

const FAULT_TEXT: Record<PublicationFault['kind'], string> = {
  unreadable: 'it is not a Quest delegation',
  'other-chain': 'it was signed for another chain',
  'delegate-mismatch': 'its delegate does not match',
  'delegator-mismatch': 'its delegator is not the account of the wallet it names',
  'not-published-by-signer': 'it was not signed by this wallet',
  withdrawn: 'it was withdrawn',
  'parent-missing': 'the delegation it passes on is not published',
  chain: 'it does not verify on chain (signature, voting account, delegation manager, or revoked)',
}

/** Publications per wallet per hour: each one costs the publisher an atom and a triple. */
const RATE = { max: 40, windowMs: 60 * 60_000 }
const recent = new Map<string, number[]>()
function rateLimit(wallet: Address) {
  const now = Date.now()
  const times = (recent.get(wallet) ?? []).filter((t) => now - t < RATE.windowMs)
  if (times.length >= RATE.max) throw new PublisherError('Too many publications from this wallet: try again later.', 429)
  recent.set(wallet, [...times, now])
}

export type PublishedTx = { part: PublishPart['kind'] | 'stake'; hash: Hex }

export type PublishResult = {
  publisher: Address
  tripleId: Hex
  /** What had to be created: null atoms and false triple when they were already on Intuition. */
  atoms: Array<'delegation' | 'account'> | null
  triple: boolean
  transactions: PublishedTx[]
}

/**
 * Publishes the signed delegation or relay a wallet sends: decoded, signed by
 * `requester` (the cookie's wallet, a rate-limit key, not a proof), verified
 * on chain with its published parents, then pinned and created with the
 * publisher's wallet, which keeps a position on the triple. An existing
 * triple the publisher holds nothing on gets that position.
 */
export async function publishDelegation(payload: string, requester: Address): Promise<PublishResult> {
  const { publisher } = deployment()
  const s = signer(publisher)
  const publication = decodePublication(payload)
  if (!publication) throw new PublisherError('Not a Quest delegation.', 400)
  const ctx = await readContext(s.address)
  const signedBy = publicationSigner(ctx, publication)
  if (!signedBy || signedBy !== getAddress(requester)) {
    throw new PublisherError('Only the wallet that signed a delegation can ask for its publication.', 403)
  }
  const check = await checkPublication(ctx, publication)
  if (!check.ok) throw new PublisherError(`Not published: ${FAULT_TEXT[check.fault.kind]}.`, 422)
  rateLimit(signedBy)

  const balance = await publicClient.getBalance({ address: s.address })
  if (balance < MIN_BALANCE) {
    console.error('[publisher] low balance', formatEther(balance))
    throw new PublisherError('The Quest publisher is out of funds.', 503)
  }

  const vault = { address: ctx.config.multivault, abi: multivaultV2Abi } as const
  const [{ minDeposit }, { defaultCurveId }] = await Promise.all([
    publicClient.readContract({ ...vault, functionName: 'getGeneralConfig' }),
    publicClient.readContract({ ...vault, functionName: 'getBondingCurveConfig' }),
  ])
  const plan = await preparePublication({
    client: publicClient,
    pin: pinThing,
    multivault: ctx.config.multivault,
    predicateId: ctx.predicateId,
    publication,
    stake: minDeposit,
  })
  if (plan.kind === 'pin-failed') throw new PublisherError(`Could not pin the delegation: ${plan.reason}`, 502)

  const transactions: PublishedTx[] = []
  for (const [i, call] of plan.calls.entries()) {
    transactions.push({ part: plan.parts[i].kind, hash: await send(s, call) })
  }
  const triple = plan.parts.some((p) => p.kind === 'triple')
  if (!triple) {
    // someone else created it: the publisher still stands behind it with a position of its own
    const shares = await publicClient.readContract({ ...vault, functionName: 'getShares', args: [s.address, plan.tripleId, defaultCurveId] })
    if (shares === 0n) {
      const data = encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: 'deposit',
        args: [s.address, plan.tripleId, defaultCurveId, 0n],
      })
      transactions.push({ part: 'stake', hash: await send(s, { to: ctx.config.multivault, data, value: minDeposit }) })
    }
  }
  const atoms = plan.parts.find((p) => p.kind === 'atoms')
  return {
    publisher: s.address,
    tripleId: plan.tripleId,
    atoms: atoms?.kind === 'atoms' ? atoms.atoms : null,
    triple,
    transactions,
  }
}

const TRIPLE_PAYLOAD = /* GraphQL */ `
  query QuestDelegationTriple($id: String!) {
    triple(term_id: $id) {
      predicate_id
      subject {
        value {
          thing {
            description
          }
        }
      }
    }
  }
`

const disabledAbi = parseAbi(['function disabledDelegations(bytes32 hash) view returns (bool)'])

export type Withdrawal = { tripleId: Hex; hash: Hex | null; reason: 'withdrawn' | 'still-active' | 'no-position' | 'not-a-delegation' }

/**
 * Withdraws the publisher's position from each listed triple whose delegation
 * the DelegationManager has disabled: the claim then stops counting (ADR
 * 0027). Anyone may ask; only a revocation on chain makes it act.
 */
export async function withdrawRevoked(tripleIds: Hex[]): Promise<Withdrawal[]> {
  const { publisher } = deployment()
  const s = signer(publisher)
  const ctx = await readContext(s.address)
  const vault = { address: ctx.config.multivault, abi: multivaultV2Abi } as const
  const { defaultCurveId } = await publicClient.readContract({ ...vault, functionName: 'getBondingCurveConfig' })

  const out: Withdrawal[] = []
  for (const tripleId of tripleIds) {
    if (!isHex(tripleId) || size(tripleId) !== 32) continue
    const read = await gqlRequest<{
      triple: { predicate_id: string; subject: { value: { thing: { description: string | null } | null } | null } | null } | null
    }>(TRIPLE_PAYLOAD, { id: tripleId.toLowerCase() })
    const publication =
      read.triple?.predicate_id.toLowerCase() === ctx.predicateId.toLowerCase()
        ? decodePublication(read.triple.subject?.value?.thing?.description)
        : null
    if (!publication) {
      out.push({ tripleId, hash: null, reason: 'not-a-delegation' })
      continue
    }
    const disabled = await publicClient.readContract({
      address: FRAMEWORK.delegationManager,
      abi: disabledAbi,
      functionName: 'disabledDelegations',
      args: [publication.delegation.hash],
    })
    if (!disabled) {
      out.push({ tripleId, hash: null, reason: 'still-active' })
      continue
    }
    const shares = await publicClient.readContract({ ...vault, functionName: 'getShares', args: [s.address, tripleId, defaultCurveId] })
    if (shares === 0n) {
      out.push({ tripleId, hash: null, reason: 'no-position' })
      continue
    }
    const data = encodeFunctionData({ abi: multivaultV2Abi, functionName: 'redeem', args: [s.address, tripleId, defaultCurveId, shares, 0n] })
    out.push({ tripleId, hash: await send(s, { to: ctx.config.multivault, data, value: 0n }), reason: 'withdrawn' })
  }
  return out
}
