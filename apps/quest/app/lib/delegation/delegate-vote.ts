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
  reason: (Castability & { castable: false })['reason'] | 'carried-twice'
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
    for (const voice of selected.cast) {
      const lines = await resolveVoteLines(client, {
        multivault,
        wallet: voice.wallet,
        curveId,
        slippageBps,
        redeems: [],
        deposits: split.deposits,
      })
      casts.push({ wallet: getAddress(voice.wallet), chain: voice.chain, deposits: lines.deposits, scaled: split.scaled })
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
    notCast: selected.notCast,
  }
}
