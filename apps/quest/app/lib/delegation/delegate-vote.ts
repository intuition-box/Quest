import type { Delegation } from '@metamask/smart-accounts-kit'
import { getAddress, isAddressEqual, type Address, type Hex, type PublicClient } from 'viem'

import { multivaultV2Abi } from '../intuition/abi'
import type { Castability } from './quest-schedule'
import { DELEGATED_CAST_CAP } from './voice-delegation'
import {
  buildVotesCall,
  resolveVoteLines,
  type DepositLine,
  type QuestScopeWitness,
  type RedeemLine,
  type VoiceVote,
} from './vote'
import type { WalletCall } from './voting-account'

/**
 * A delegate's vote (ADR 0052): its own voice, and every castable voice it
 * carries, cast in the same `redeemDelegations` with the same percentage
 * split, each carried voice capped at 1 TRUST (`ValueLte`, ADR 0046), every
 * deposit on the vault's default curve (`QuestScope`, ADR 0061). The delegate
 * cannot leave a castable voice out.
 */

/** One line of a split: TRUST staked on a term. */
export type SplitLine = { termId: Hex; assets: bigint }

/**
 * A carried voice's split: the delegate's own amounts when they total 1 TRUST
 * or less, else scaled down so they total at most 1 TRUST with the same
 * percentages. Amounts round down; a line that rounds to nothing is dropped.
 */
export function carriedSplit(split: readonly SplitLine[]): { deposits: SplitLine[]; scaled: boolean } {
  const total = split.reduce((sum, line) => sum + line.assets, 0n)
  if (total <= DELEGATED_CAST_CAP) return { deposits: [...split], scaled: false }
  const deposits = split
    .map((line) => ({ termId: line.termId, assets: (line.assets * DELEGATED_CAST_CAP) / total }))
    .filter((line) => line.assets > 0n)
  return { deposits, scaled: true }
}

/** A voice the delegate carries, as the session reads it (`voiceCastability`, ADR 0050). */
export type CarriedVoice = {
  /** Leaf to root, the delegate's wallet as the leaf's delegate. */
  chain: Delegation[]
  /** The voice's owner: the chain's root wallet. */
  wallet: Address
  castability: Castability
}

export type DelegateVoteInput = {
  multivault: Address
  /** The delegate's wallet: the redeemer of every chain. */
  wallet: Address
  /** The delegate's own self-delegation. */
  selfDelegation: Delegation
  slippageBps: bigint
  /** The delegate's own withdrawals (ADR 0013); carried voices never withdraw (ADR 0041). */
  redeems: Array<{ termId: Hex; shares: bigint | 'max' }>
  /** The delegate's own split, repeated on each carried voice. */
  deposits: SplitLine[]
  /** Every voice the delegate carries: each castable one is cast. */
  carried: readonly CarriedVoice[]
  questScope?: QuestScopeWitness
}

export type CarriedCast = {
  wallet: Address
  chain: Delegation[]
  /** The amounts deposited for the voice, to show before signing. */
  deposits: DepositLine[]
  /** Whether the delegate's split was scaled down to the 1 TRUST cap for this voice. */
  scaled: boolean
}

export type NotCast = {
  wallet: Address
  /** `no-split`: castable, but the delegate's own vote stakes nothing to repeat. */
  reason: (Castability & { castable: false })['reason'] | 'carried-twice' | 'no-split'
}

export type DelegateVote = {
  call: WalletCall & { data: Hex }
  /** The vault's default curve, read live: every line of the vote uses it. */
  curveId: bigint
  own: { redeems: RedeemLine[]; deposits: DepositLine[] }
  casts: CarriedCast[]
  notCast: NotCast[]
}

/** The castable voices, each owner once (its cast flag allows one cast per quest, ADR 0042), and the rest with why. */
function selectCarried(carried: readonly CarriedVoice[], delegate: Address) {
  const cast: CarriedVoice[] = []
  const notCast: NotCast[] = []
  const owners = new Set<Address>()
  for (const voice of carried) {
    const owner = getAddress(voice.wallet)
    if (isAddressEqual(owner, delegate)) throw new Error('A carried voice cannot be the delegate’s own voice')
    if (!voice.castability.castable) {
      notCast.push({ wallet: owner, reason: voice.castability.reason })
    } else if (owners.has(owner)) {
      notCast.push({ wallet: owner, reason: 'carried-twice' })
    } else {
      owners.add(owner)
      cast.push(voice)
    }
  }
  return { cast, notCast }
}

/**
 * Plans the delegate's vote: reads the default curve, sizes the delegate's own
 * lines, gives each castable carried voice the delegate's split (scaled to
 * 1 TRUST above it), and builds the one call that casts them all. When the
 * delegate stakes nothing, no carried voice is cast: there is no split to repeat.
 *
 * Every voice deposits on the same terms in one call, one after the other, so
 * a carried line's slippage floor is the shares it gets after the deposits
 * before it (`MultiVault_SlippageExceeded` on the fork with floors read at
 * today's state): the curve's shares for those assets,
 * `preview(before + assets) - preview(before)`, lowered by the entry fee each
 * earlier deposit leaves in the vault, which raises the share price by at most
 * `(den - protocol) / (den - entry - protocol)` per deposit.
 */
export async function planDelegateVote(client: PublicClient, input: DelegateVoteInput): Promise<DelegateVote> {
  const { multivault, wallet, selfDelegation, slippageBps, redeems, deposits, carried, questScope } = input
  const { defaultCurveId: curveId } = await client.readContract({
    address: multivault,
    abi: multivaultV2Abi,
    functionName: 'getBondingCurveConfig',
  })
  const selected = selectCarried(carried, getAddress(wallet))
  const ownLines = await resolveVoteLines(client, { multivault, wallet, curveId, slippageBps, redeems, deposits })

  const casts: CarriedCast[] = []
  if (deposits.length > 0) {
    const split = carriedSplit(deposits)
    const preview = async (termId: Hex, assets: bigint) => {
      if (assets === 0n) return 0n
      const [shares] = await client.readContract({
        address: multivault,
        abi: multivaultV2Abi,
        functionName: 'previewDeposit',
        args: [termId, curveId, assets],
      })
      return shares
    }
    const [fees, { feeDenominator }] = await Promise.all([
      client.readContract({ address: multivault, abi: multivaultV2Abi, functionName: 'getVaultFees' }),
      client.readContract({ address: multivault, abi: multivaultV2Abi, functionName: 'getGeneralConfig' }),
    ])
    const retained = feeDenominator - fees.entryFee - fees.protocolFee
    const kept = feeDenominator - fees.protocolFee
    const afterFees = (shares: bigint, deposits: number) => {
      let out = shares
      for (let i = 0; i < deposits; i++) out = (out * retained) / kept
      return out
    }
    const floor = (shares: bigint) => (shares * (10_000n - slippageBps)) / 10_000n
    // TRUST deposited on each term earlier in the call, and how many deposits: the delegate's own, then each carried voice
    const landed = new Map<string, { assets: bigint; deposits: number }>()
    const land = (termId: Hex, assets: bigint) => {
      const key = termId.toLowerCase()
      const prior = landed.get(key) ?? { assets: 0n, deposits: 0 }
      landed.set(key, { assets: prior.assets + assets, deposits: prior.deposits + 1 })
      return prior
    }
    for (const d of deposits) land(d.termId, d.assets)
    for (const voice of selected.cast) {
      const lines: DepositLine[] = []
      for (const line of split.deposits) {
        const before = land(line.termId, line.assets)
        const shares =
          (await preview(line.termId, before.assets + line.assets)) - (await preview(line.termId, before.assets))
        lines.push({ ...line, minShares: floor(afterFees(shares, before.deposits)) })
      }
      casts.push({ wallet: getAddress(voice.wallet), chain: voice.chain, deposits: lines, scaled: split.scaled })
    }
  }

  const voices: VoiceVote[] = [
    { chain: [selfDelegation], wallet, ...ownLines },
    ...casts.map((c) => ({ chain: c.chain, wallet: c.wallet, redeems: [], deposits: c.deposits })),
  ]
  return {
    call: buildVotesCall({ multivault, curveId, voices, questScope }),
    curveId,
    own: ownLines,
    casts,
    notCast:
      deposits.length > 0
        ? selected.notCast
        : [...selected.cast.map((v) => ({ wallet: getAddress(v.wallet), reason: 'no-split' as const })), ...selected.notCast],
  }
}
