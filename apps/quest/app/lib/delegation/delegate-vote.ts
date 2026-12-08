import type { Delegation } from '@metamask/smart-accounts-kit'
import { getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import { getAddress, isAddressEqual, parseAbi, type Address, type Hex, type PublicClient } from 'viem'

import { multivaultV2Abi } from '../intuition/abi'
import { windowStatus, type DelegationWindow } from './delegation-window'
import { delegationTerms, expiryOf, validAfterOf } from './delegations'
import { FRAMEWORK } from './framework'
import { readUsedFlags, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildVotesCall, chainCap, type DepositLine, type VoiceVote } from './vote'
import type { WalletCall } from './voting-account'

/**
 * A delegate's vote for the voices it carries (spec/plan/quest-delegation.md
 * "The delegate's vote in the app", ADRs 0012, 0013): every delegation
 * still usable on the quest, in one `redeemDelegations`, each with the
 * delegate's own split scaled down, keeping the percentages, to its chain's
 * cap and to its voting account's balance. A voice with a line under the
 * vault's minimum deposit is left out whole, its split never altered
 * (ADR 0026). The delegate's own vote is a
 * separate transaction from its wallet, as every owner's is. The delegate
 * cannot leave a usable delegation out; every other one comes back with the
 * reason. No voice deposits on the side of an entry opposite its owner's
 * position: the vault would revert the whole call (ADR 0013).
 */

/** One line of a split: TRUST staked on a term. */
export type SplitLine = { termId: Hex; assets: bigint }

/** A chain the delegate carries, verified (`verifyChain`): leaf to root, the delegate as the leaf's delegate. */
export type CarriedChain = { chain: Delegation[]; owner: Address }

export type NotCastReason =
  /** The chain's root is the delegate's own voice: it votes that one itself. */
  | 'own-voice'
  /** No timestamp schedule held by an admin: delegates cannot vote on this quest. */
  | 'unscheduled'
  | 'window-not-open'
  | 'window-closed'
  /** A link was disabled by its delegator. */
  | 'revoked'
  /** A link's `TimestampEnforcer` expiry has passed. */
  | 'expired'
  | 'not-yet-valid'
  /** A link's domain does not hold this quest. */
  | 'out-of-domain'
  /** A link was already used on this quest, by this delegate or another (ADR 0004). */
  | 'used'
  /** A link is already in another chain of this vote: its flag would refuse the second. */
  | 'shares-a-delegation'
  /** The delegate's own vote stakes nothing to repeat. */
  | 'no-split'
  /** The owner's voting account has no TRUST left for this vote. */
  | 'empty-balance'
  /** The owner holds the other side of every entry the split stakes (ADR 0013). */
  | 'holds-other-side'
  /** A line, scaled to the cap and the budget, is under the vault's minimum deposit (ADR 0026). */
  | 'below-minimum'

/** Every reason but the minimum deposit's, which carries the minimum. */
type PlainReason = Exclude<NotCastReason, 'below-minimum'>

export type NotCast =
  | { owner: Address; delegationHash: Hex; reason: PlainReason }
  /** `minDeposit`: the vault's minimum the line was checked against, read live. */
  | { owner: Address; delegationHash: Hex; reason: 'below-minimum'; minDeposit: bigint }

/**
 * A deposit left out because its owner already holds the other side of the
 * entry: `MultiVault_HasCounterStake` would revert the call (ADR 0013).
 */
export type CounterStake = {
  owner: Address
  /** The term the split stakes. */
  termId: Hex
  entryId: Hex
  /** The side the owner already holds. */
  holds: 'for' | 'against'
}

export type CarriedCast = {
  owner: Address
  chain: Delegation[]
  /** The amounts deposited for the owner, to show before signing. */
  deposits: DepositLine[]
  /** Whether the delegate's split was scaled down for this vote. */
  scaled: boolean
  /** The lowest cap per quest of the chain's links. */
  cap: bigint
  /** The owner's voting account balance before this vote. */
  balance: bigint
}

export type DelegateVoteInput = {
  config: QuestVoteEnforcerConfig
  /** The delegate's wallet; its delegation manager is the redeemer of every chain. */
  wallet: Address
  slippageBps: bigint
  /** The delegate's own split, repeated on each carried vote. */
  deposits: SplitLine[]
  questId: Hex
  /** The entry behind each term id (`readEntryWitness`). */
  entryOf: (termId: Hex) => Hex | undefined
  window: DelegationWindow
  /** Unix seconds, ideally the latest block's. */
  now: bigint
  carried: readonly CarriedChain[]
}

export type DelegateVote = {
  /** Null when no carried voice is cast. */
  call: (WalletCall & { data: Hex }) | null
  /** The vault's default curve, read live: every line of the vote uses it. */
  curveId: bigint
  casts: CarriedCast[]
  notCast: NotCast[]
  /** Every carried deposit left out for a position on the other side. */
  dropped: CounterStake[]
}

/**
 * The split under `bound`: unchanged when it fits, else every line scaled by
 * `bound / total`, rounding down, so the percentages hold and the total never
 * passes the bound. A line that rounds to nothing is dropped.
 */
export function scaleSplit(split: readonly SplitLine[], bound: bigint): { deposits: SplitLine[]; scaled: boolean } {
  const total = split.reduce((sum, line) => sum + line.assets, 0n)
  if (total <= bound) return { deposits: [...split], scaled: false }
  const deposits = split
    .map((line) => ({ termId: line.termId, assets: (line.assets * bound) / total }))
    .filter((line) => line.assets > 0n)
  return { deposits, scaled: true }
}

const managerAbi = parseAbi(['function disabledDelegations(bytes32 hash) view returns (bool)'])

type Reads = Pick<PublicClient, 'readContract' | 'getBalance'>

const rootOf = (chain: readonly Delegation[]) => chain[chain.length - 1]

/** Every link's hash, leaf to root, lowercased. */
const hashesOf = (chain: readonly Delegation[]) => chain.map((link) => getDelegationHashOffchain(link).toLowerCase() as Hex) // lowercasing keeps hex

/**
 * The links that carry Quest's rules (domain, cap, used once per quest): all
 * but the owner's link to its delegation manager, which every voice of that
 * owner stands on and which has no use flag.
 */
const ruled = (chain: readonly Delegation[], config: QuestVoteEnforcerConfig) => chain.filter((link) => delegationTerms(link, config) !== null)

/** Whether `questId` is in the link's domain: the collection, the quest itself, or `(quest, best of, domain)` exists. */
async function inDomain(client: Reads, config: QuestVoteEnforcerConfig, questId: Hex, link: Delegation): Promise<boolean> {
  const domainId = delegationTerms(link, config)?.domainId.toLowerCase()
  if (!domainId) return false
  if (domainId === config.collectionId.toLowerCase() || domainId === questId.toLowerCase()) return true
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const
  const tripleId = await client.readContract({ ...vault, functionName: 'calculateTripleId', args: [questId, config.bestOfId, domainId as Hex] }) // lowercased term id
  return client.readContract({ ...vault, functionName: 'isTermCreated', args: [tripleId] })
}

type Side = { entryId: Hex; holds: CounterStake['holds']; opposite: Hex }

/**
 * Each split term's entry, the side an owner would already hold to block it,
 * and that side's term: `(entry, best of, quest)` and its counter-triple.
 * A term that is neither is left to the enforcer, which refuses it.
 */
async function sidesOf(client: Reads, input: DelegateVoteInput): Promise<Map<string, Side>> {
  const { config, questId, entryOf, deposits } = input
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const
  const sides = new Map<string, Side>()
  for (const { termId } of deposits) {
    const entryId = entryOf(termId)
    if (!entryId || sides.has(termId.toLowerCase())) continue
    const triple = await client.readContract({ ...vault, functionName: 'calculateTripleId', args: [entryId, config.bestOfId, questId] })
    const counter = await client.readContract({ ...vault, functionName: 'getCounterIdFromTripleId', args: [triple] })
    const term = termId.toLowerCase()
    if (term === triple.toLowerCase()) sides.set(term, { entryId, holds: 'against', opposite: counter })
    else if (term === counter.toLowerCase()) sides.set(term, { entryId, holds: 'for', opposite: triple })
  }
  return sides
}

/** The split terms `owner` holds the other side of, on the default curve. */
async function counterStakes(
  client: Reads,
  { multivault, curveId, sides, owner, terms }: {
    multivault: Address
    curveId: bigint
    sides: Map<string, Side>
    owner: Address
    terms: readonly Hex[]
  },
): Promise<CounterStake[]> {
  const out: CounterStake[] = []
  for (const termId of terms) {
    const side = sides.get(termId.toLowerCase())
    if (!side) continue
    const shares = await client.readContract({ address: multivault, abi: multivaultV2Abi, functionName: 'getShares', args: [owner, side.opposite, curveId] })
    if (shares > 0n) out.push({ owner, termId, entryId: side.entryId, holds: side.holds })
  }
  return out
}

const isDropped = (stakes: readonly CounterStake[], termId: Hex) =>
  stakes.some((c) => c.termId.toLowerCase() === termId.toLowerCase())

/** The first reason a chain cannot be used on the quest now, from chain state; null when it can. */
async function chainState(
  client: Reads,
  input: DelegateVoteInput,
  chain: readonly Delegation[],
): Promise<PlainReason | null> {
  const { config, questId, now } = input
  const hashes = hashesOf(chain)
  const [disabled, used, domains] = await Promise.all([
    Promise.all(
      hashes.map((hash) =>
        client.readContract({ address: FRAMEWORK.delegationManager, abi: managerAbi, functionName: 'disabledDelegations', args: [hash] }),
      ),
    ),
    readUsedFlags(client, { config, questId, hashes: hashesOf(ruled(chain, config)) }),
    Promise.all(ruled(chain, config).map((link) => inDomain(client, config, questId, link))),
  ])
  if (disabled.some(Boolean)) return 'revoked'
  // TimestampEnforcer: valid while after < now < before (delegation-framework v1.3.0)
  const expired = (link: Delegation) => {
    const before = expiryOf(link)
    return before !== null && now >= before
  }
  const early = (link: Delegation) => {
    const after = validAfterOf(link)
    return after !== null && now <= after
  }
  if (chain.some(expired)) return 'expired'
  if (chain.some(early)) return 'not-yet-valid'
  if (domains.some((ok) => !ok)) return 'out-of-domain'
  if (hashes.some((hash) => used[hash])) return 'used'
  return null
}

/**
 * Plans the delegate's vote for the voices it carries: reads the default
 * curve and each carried chain's state, gives each usable chain the
 * delegate's split scaled to its cap and to what its voting account holds
 * (shared between two delegations of one owner), and builds the one call that
 * votes them all. Plan it after the delegate's own direct vote has landed:
 * the previews then include it.
 *
 * Every voice deposits on the same terms in one call, one after the other, so
 * a carried line's slippage floor is the shares it gets after the deposits
 * before it: the curve's shares for those assets,
 * `preview(before + assets) - preview(before)`, lowered by the entry fee each
 * earlier deposit leaves in the vault, which raises the share price by at most
 * `(den - protocol) / (den - entry - protocol)` per deposit.
 */
export async function planDelegateVote(client: Reads, input: DelegateVoteInput): Promise<DelegateVote> {
  const { config, wallet, slippageBps, deposits, questId, entryOf, window, now, carried } = input
  const multivault = config.multivault
  const vault = { address: multivault, abi: multivaultV2Abi } as const
  const { defaultCurveId: curveId } = await client.readContract({ ...vault, functionName: 'getBondingCurveConfig' })
  const sides = deposits.length > 0 ? await sidesOf(client, input) : new Map<string, Side>()
  const splitTerms = deposits.map((d) => d.termId)
  const dropped: CounterStake[] = []
  const stakesOf = new Map<Address, CounterStake[]>()

  const status = windowStatus(window, now)
  const closed: PlainReason | null =
    status === 'unscheduled' ? 'unscheduled' : status === 'not-open' ? 'window-not-open' : status === 'closed' ? 'window-closed' : null

  const notCast: NotCast[] = []
  const usable: Array<CarriedChain & { cap: bigint; blocked: CounterStake[] }> = []
  const seen = new Set<Hex>()
  for (const carriedChain of carried) {
    const { chain } = carriedChain
    const owner = getAddress(carriedChain.owner)
    // two voices may stand on one owner's manager link; they may not share a delegation or a relay
    const hashes = hashesOf(ruled(chain, config))
    let reason: PlainReason | null = isAddressEqual(owner, wallet)
      ? 'own-voice'
      : (closed ??
        (await chainState(client, input, chain)) ??
        (hashes.some((hash) => seen.has(hash)) ? 'shares-a-delegation' : deposits.length === 0 ? 'no-split' : null))
    let blocked: CounterStake[] = []
    if (!reason) {
      if (!stakesOf.has(owner)) {
        const stakes = await counterStakes(client, { multivault, curveId, sides, owner, terms: splitTerms })
        stakesOf.set(owner, stakes)
        dropped.push(...stakes)
      }
      blocked = stakesOf.get(owner) ?? []
      // every line blocked: the voice stays out of the call and its delegation unused
      if (splitTerms.every((termId) => isDropped(blocked, termId))) reason = 'holds-other-side'
    }
    if (reason) {
      notCast.push({ owner, delegationHash: getDelegationHashOffchain(chain[0]), reason })
      continue
    }
    hashes.forEach((hash) => seen.add(hash))
    usable.push({ chain, owner, cap: chainCap(chain, config) ?? 0n, blocked })
  }

  const casts: CarriedCast[] = []
  if (usable.length > 0) {
    const [fees, { feeDenominator, minDeposit }] = await Promise.all([
      client.readContract({ ...vault, functionName: 'getVaultFees' }),
      client.readContract({ ...vault, functionName: 'getGeneralConfig' }),
    ])
    const retained = feeDenominator - fees.entryFee - fees.protocolFee
    const kept = feeDenominator - fees.protocolFee
    const afterFees = (shares: bigint, earlier: number) => {
      let out = shares
      for (let i = 0; i < earlier; i++) out = (out * retained) / kept
      return out
    }
    const floor = (shares: bigint) => (shares * (10_000n - slippageBps)) / 10_000n
    const preview = async (termId: Hex, assets: bigint) => {
      if (assets === 0n) return 0n
      const [shares] = await client.readContract({ ...vault, functionName: 'previewDeposit', args: [termId, curveId, assets] })
      return shares
    }
    // TRUST deposited on each term earlier in the call, and by how many deposits
    const landed = new Map<string, { assets: bigint; deposits: number }>()
    const land = (termId: Hex, assets: bigint) => {
      const key = termId.toLowerCase()
      const prior = landed.get(key) ?? { assets: 0n, deposits: 0 }
      landed.set(key, { assets: prior.assets + assets, deposits: prior.deposits + 1 })
      return prior
    }

    // what each voting account still holds for this vote, shared by its owner's delegations
    const left = new Map<Address, bigint>()
    for (const { chain, owner, cap, blocked } of usable) {
      const account = getAddress(rootOf(chain).delegator)
      if (!left.has(account)) left.set(account, await client.getBalance({ address: account }))
      const balance = left.get(account) ?? 0n
      const bound = cap < balance ? cap : balance
      // scaled as the whole split, then the blocked lines left out: their share stays unspent (ADR 0013)
      const scaledSplit = scaleSplit(deposits, bound)
      const split = { ...scaledSplit, deposits: scaledSplit.deposits.filter((line) => !isDropped(blocked, line.termId)) }
      if (split.deposits.length === 0) {
        notCast.push({ owner, delegationHash: getDelegationHashOffchain(chain[0]), reason: 'empty-balance' })
        continue
      }
      // every line still cast, a line scaled to nothing included, at least the minimum: the vault
      // refuses `assets < minDeposit` and the whole call with it; the split is never altered (ADR 0026)
      const scaledTo = (termId: Hex) => scaledSplit.deposits.find((line) => line.termId === termId)?.assets ?? 0n
      if (deposits.some((line) => !isDropped(blocked, line.termId) && scaledTo(line.termId) < minDeposit)) {
        notCast.push({ owner, delegationHash: getDelegationHashOffchain(chain[0]), reason: 'below-minimum', minDeposit })
        continue
      }
      const lines: DepositLine[] = []
      for (const line of split.deposits) {
        const before = land(line.termId, line.assets)
        const shares = (await preview(line.termId, before.assets + line.assets)) - (await preview(line.termId, before.assets))
        lines.push({ ...line, minShares: floor(afterFees(shares, before.deposits)) })
      }
      const stake = lines.reduce((sum, l) => sum + l.assets, 0n)
      left.set(account, balance - stake)
      casts.push({ owner, chain, deposits: lines, scaled: split.scaled, cap, balance })
    }
  }

  const voices: VoiceVote[] = casts.map((c) => ({ chain: c.chain, wallet: c.owner, deposits: c.deposits }))
  // casts exist only inside an open window, so the window is scheduled whenever there is a call
  const call =
    voices.length > 0 && window.kind === 'scheduled'
      ? buildVotesCall({
          multivault,
          curveId,
          voices,
          quest: { config, questId, entryOf, startsOn: window.startsOn, endsOn: window.endsOn },
        })
      : null
  return {
    call,
    curveId,
    casts,
    notCast,
    dropped,
  }
}
