import { ExecutionMode, type Delegation } from '@metamask/smart-accounts-kit'
import {
  encodePermissionContexts,
  encodeSingleExecution,
  getDelegationHashOffchain,
} from '@metamask/smart-accounts-kit/utils'
import {
  BaseError,
  encodeFunctionData,
  isAddressEqual,
  isHex,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  zeroAddress,
} from 'viem'

import { multivaultV2Abi } from '../intuition/abi'
import { FRAMEWORK } from './framework'
import { decodeQuestVoteTerms, encodeQuestVoteArgs, type QuestVoteEnforcerConfig, type ScheduleWitness } from './quest-vote-enforcer'
import { decodeRevert, revertMessage } from './revert-messages'
import type { WalletCall } from './voting-account'

/**
 * A delegate's vote for the voices it carries: one `redeemDelegations`
 * transaction from its wallet (spec/plan/quest-delegation.md, ADRs 0012, 0013).
 */

const delegationManagerAbi = parseAbi([
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

export type DepositLine = { termId: Hex; assets: bigint; minShares: bigint }

export const stakeOf = (deposits: DepositLine[]) =>
  deposits.reduce((sum, d) => sum + d.assets, 0n)

/** `part` as a percent of `whole`, one decimal, trailing zero dropped; 0 % of an empty whole. */
export function percentOf(part: bigint, whole: bigint): string {
  if (whole === 0n) return '0 %'
  const tenths = (part * 1000n + whole / 2n) / whole
  const units = tenths / 10n
  const decimal = tenths % 10n
  return decimal === 0n ? `${units} %` : `${units}.${decimal} %`
}

/** A carried voice's stakes: one `depositBatch` credited to its owner's wallet. */
function depositExecution(
  { multivault, curveId }: { multivault: Address; curveId: bigint },
  { wallet, deposits }: { wallet: Address; deposits: DepositLine[] },
): Hex {
  return encodeSingleExecution({
    target: multivault,
    value: stakeOf(deposits),
    callData: encodeFunctionData({
      abi: multivaultV2Abi,
      functionName: 'depositBatch',
      args: [
        wallet,
        deposits.map((d) => d.termId),
        deposits.map(() => curveId),
        deposits.map((d) => d.assets),
        deposits.map((d) => d.minShares),
      ],
    }),
  })
}

/** One voice a delegate carries: its chain and the stakes cast for its owner. */
export type VoiceVote = {
  /** Leaf to root: `[A → B]` for a delegation to the wallet, `[B → C relay, A → B]` for a relayed one. */
  chain: Delegation[]
  /** The voice's owner, the chain's root wallet: receiver of every deposit. */
  wallet: Address
  deposits: DepositLine[]
}

/** What `QuestVoteEnforcer` needs from the redeemer (ADR 0008). */
export type QuestVoteArgs = {
  config: QuestVoteEnforcerConfig
  questId: Hex
  entryOf: (termId: Hex) => Hex | undefined
  startsOn: ScheduleWitness
  endsOn: ScheduleWitness
}

export type VotesPlan = {
  multivault: Address
  curveId: bigint
  voices: VoiceVote[]
  quest: QuestVoteArgs
}

/**
 * Every caveat of a chain with the args this execution needs: the quest, the
 * entries and the schedule witnesses on each `QuestVoteEnforcer` link,
 * nothing on an expiry. Args are not signed, so the delegations stay valid.
 */
const MANAGER_LINK_ENFORCERS = [FRAMEWORK.enforcers.allowedTargets, FRAMEWORK.enforcers.allowedMethods, FRAMEWORK.enforcers.allowedCalldata]

function withArgs(chain: Delegation[], wallet: Address, termIds: Hex[], quest: QuestVoteArgs) {
  return chain.map((link) => ({
    ...link,
    caveats: link.caveats.map((caveat) => {
      if (isAddressEqual(caveat.enforcer, FRAMEWORK.enforcers.timestamp)) return { ...caveat, args: '0x' as Hex }
      // the limits of a voting account's link to its delegation manager take no args
      if (MANAGER_LINK_ENFORCERS.some((e) => isAddressEqual(caveat.enforcer, e))) return { ...caveat, args: '0x' as Hex }
      if (!isAddressEqual(quest.config.enforcer, caveat.enforcer)) {
        throw new Error(`Caveat ${caveat.enforcer} needs args this vote cannot give: pass the quest of a QuestVoteEnforcer deployment`)
      }
      if (!isAddressEqual(decodeQuestVoteTerms(caveat.terms)?.wallet ?? zeroAddress, wallet)) {
        throw new Error(`The chain's QuestVoteEnforcer does not name the voice's wallet ${wallet}`)
      }
      const entryIds = termIds.map((termId) => {
        const entryId = quest.entryOf(termId)
        if (!entryId) throw new Error(`No entry known behind term ${termId}`)
        return entryId
      })
      return {
        ...caveat,
        args: encodeQuestVoteArgs({ questId: quest.questId, entryIds, startsOn: quest.startsOn, endsOn: quest.endsOn }),
      }
    }),
  }))
}

/** The lowest `capPerQuest` the chain's links sign; null when none carries `QuestVoteEnforcer`. */
export function chainCap(chain: readonly Delegation[], config: QuestVoteEnforcerConfig): bigint | null {
  const caps = chain.flatMap((link) =>
    link.caveats
      .filter((c) => isAddressEqual(c.enforcer, config.enforcer))
      .map((c) => decodeQuestVoteTerms(c.terms)?.capPerQuest ?? 0n),
  )
  return caps.length === 0 ? null : caps.reduce((low, cap) => (cap < low ? cap : low))
}

/**
 * A carried voice is one deposit execution, at most the lowest cap of its
 * chain (ADRs 0004, 0005), and shares no delegation with another voice of the
 * call: the use flag of the first would refuse the second.
 */
function assertCarried(voice: VoiceVote, quest: QuestVoteArgs, used: Set<string>): void {
  const cap = chainCap(voice.chain, quest.config)
  if (cap !== null && stakeOf(voice.deposits) > cap) {
    throw new Error(`A carried vote stays within its chain's cap per quest: voice of ${voice.wallet}`)
  }
  for (const link of voice.chain) {
    // the owner's link to its delegation manager has no use flag: its voices share it
    if (!link.caveats.some((c) => isAddressEqual(c.enforcer, quest.config.enforcer))) continue
    const hash = getDelegationHashOffchain(link).toLowerCase()
    if (used.has(hash)) throw new Error(`A delegation is used once per quest: ${hash} appears in two chains`)
    used.add(hash)
  }
}

/**
 * Builds the delegate's vote for every voice it carries: one
 * `redeemDelegations`, one chain per voice, each executing on its root voting
 * account and crediting its root wallet. The delegate's own vote is not here:
 * it goes from its wallet directly, as every owner's does (ADR 0012).
 */
export function buildVotesCall(plan: VotesPlan): WalletCall & { data: Hex } {
  const { multivault, curveId, voices, quest } = plan
  const redeemer = voices[0]?.chain[0]?.delegate
  const contexts: Delegation[][] = []
  const executions: Hex[] = []
  const used = new Set<string>()
  for (const voice of voices) {
    if (voice.chain.length === 0) throw new Error('A voice needs a delegation chain')
    if (!redeemer || !isAddressEqual(voice.chain[0].delegate, redeemer)) {
      throw new Error('Every chain of one vote must be redeemed by the same wallet')
    }
    if (isAddressEqual(voice.wallet, redeemer)) {
      throw new Error('A wallet votes its own voice directly, not through its voting account (ADR 0012)')
    }
    if (voice.deposits.length === 0) continue
    assertCarried(voice, quest, used)
    const termIds = voice.deposits.map((d) => d.termId)
    contexts.push(withArgs(voice.chain, voice.wallet, termIds, quest))
    executions.push(depositExecution({ multivault, curveId }, voice))
  }
  if (executions.length === 0) throw new Error('Nothing to vote')

  return {
    to: FRAMEWORK.delegationManager,
    value: 0n,
    data: encodeFunctionData({
      abi: delegationManagerAbi,
      functionName: 'redeemDelegations',
      args: [encodePermissionContexts(contexts), executions.map(() => ExecutionMode.SingleDefault), executions],
    }),
  }
}

/** First revert payload in a viem error chain. */
function revertData(error: unknown): Hex | null {
  let current: unknown = error
  while (current && typeof current === 'object') {
    const data: unknown = 'data' in current ? current.data : undefined
    if (typeof data === 'string' && isHex(data) && data.length > 2) return data
    current = 'cause' in current ? current.cause : undefined
  }
  return null
}

/**
 * A refusal: `reason` is the decoded revert, for logs and tests; `message`
 * the cause the user reads (`revert-messages.ts`), the reason itself when it
 * speaks for itself.
 */
export type Preflight = { ok: true } | { ok: false; reason: string; message: string }

/** The refusal a revert payload stands for. */
export function refusal(data: Hex): Preflight & { ok: false } {
  const reason = decodeRevert(data)
  return { ok: false, reason, message: revertMessage(data) ?? reason }
}

/** The refusal of a failed call: its decoded revert, else viem's message. */
function failedCall(error: unknown): Preflight & { ok: false } {
  const data = revertData(error)
  if (data) return refusal(data)
  const reason =
    error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message.split('\n')[0] : String(error)
  return { ok: false, reason, message: reason }
}

/**
 * Simulates a call with `eth_call` from the wallet: signature checks and
 * every enforcer run, nothing is spent, and a revert comes back with its
 * reason before the wallet is asked to sign.
 */
export async function preflightCall(client: Pick<PublicClient, 'call'>, wallet: Address, call: WalletCall): Promise<Preflight> {
  try {
    await client.call({ account: wallet, to: call.to, data: call.data, value: call.value })
    return { ok: true }
  } catch (error) {
    return failedCall(error)
  }
}
