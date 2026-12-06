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
 * The vote through delegations: one `redeemDelegations` transaction from the
 * wallet moves its own split and, for a delegate, every voice it carries
 * (spec/plan/quest-delegation.md, ADRs 0003, 0006).
 */

const delegationManagerAbi = parseAbi([
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

export type RedeemLine = { termId: Hex; shares: bigint; minAssets: bigint }
export type DepositLine = { termId: Hex; assets: bigint; minShares: bigint }

export type VotePlan = {
  /** The wallet's own signed self-delegation: its voice is the chain [self-delegation]. */
  selfDelegation: Delegation
  multivault: Address
  /** Receiver of every deposit and redemption: the voice's owner. */
  wallet: Address
  curveId: bigint
  redeems: RedeemLine[]
  deposits: DepositLine[]
}

/**
 * Turns the vote screen's plan into exact lines, read from the vault: a
 * withdrawal of `'max'` (or more than held) takes the wallet's whole position,
 * and every line gets a slippage floor from the vault's own preview, as the
 * app's wallet transactions do (`lib/intuition/multivault.ts`).
 */
export async function resolveVoteLines(
  client: Pick<PublicClient, 'readContract'>,
  {
    multivault,
    wallet,
    curveId,
    slippageBps,
    redeems,
    deposits,
  }: {
    multivault: Address
    wallet: Address
    curveId: bigint
    slippageBps: bigint
    redeems: Array<{ termId: Hex; shares: bigint | 'max' }>
    deposits: Array<{ termId: Hex; assets: bigint }>
  },
): Promise<{ redeems: RedeemLine[]; deposits: DepositLine[] }> {
  const vault = { address: multivault, abi: multivaultV2Abi } as const
  const floor = (amount: bigint) => (amount * (10_000n - slippageBps)) / 10_000n

  const sized = await Promise.all(
    redeems.map(async (r) => {
      const max = await client.readContract({ ...vault, functionName: 'maxRedeem', args: [wallet, r.termId, curveId] })
      return { termId: r.termId, shares: r.shares === 'max' || r.shares > max ? max : r.shares }
    }),
  )
  const resolvedRedeems = await Promise.all(
    sized
      .filter((r) => r.shares > 0n)
      .map(async (r) => {
        const [assets] = await client.readContract({
          ...vault,
          functionName: 'previewRedeem',
          args: [r.termId, curveId, r.shares],
        })
        return { ...r, minAssets: floor(assets) }
      }),
  )
  const resolvedDeposits = await Promise.all(
    deposits.map(async (d) => {
      const [shares] = await client.readContract({
        ...vault,
        functionName: 'previewDeposit',
        args: [d.termId, curveId, d.assets],
      })
      return { ...d, minShares: floor(shares) }
    }),
  )
  return { redeems: resolvedRedeems, deposits: resolvedDeposits }
}

/** TRUST the voting account spends on a vote. */
export const stakeOf = (deposits: DepositLine[]) =>
  deposits.reduce((sum, d) => sum + d.assets, 0n)

/** The withdrawals then the stakes of one voice: two single executions at most. */
function voiceExecutions(
  { multivault, curveId }: { multivault: Address; curveId: bigint },
  { wallet, redeems, deposits }: { wallet: Address; redeems: RedeemLine[]; deposits: DepositLine[] },
): Array<{ termIds: Hex[]; execution: Hex }> {
  const out: Array<{ termIds: Hex[]; execution: Hex }> = []
  if (redeems.length > 0) {
    out.push({
      termIds: redeems.map((r) => r.termId),
      execution: encodeSingleExecution({
        target: multivault,
        value: 0n,
        callData: encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: 'redeemBatch',
          args: [
            wallet,
            redeems.map((r) => r.termId),
            redeems.map(() => curveId),
            redeems.map((r) => r.shares),
            redeems.map((r) => r.minAssets),
          ],
        }),
      }),
    })
  }
  if (deposits.length > 0) {
    out.push({
      termIds: deposits.map((d) => d.termId),
      execution: encodeSingleExecution({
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
      }),
    })
  }
  return out
}

/** One voice the wallet moves: its chain and its own lines. */
export type VoiceVote = {
  /**
   * Leaf to root: `[self-delegation]` for the wallet's own voice, `[A → B]`
   * for a delegation to it, `[B → C relay, A → B]` for a relayed one.
   */
  chain: Delegation[]
  /** The voice's owner, the chain's root wallet: receiver of every deposit and redemption. */
  wallet: Address
  redeems: RedeemLine[]
  deposits: DepositLine[]
}

/** What `QuestVoteEnforcer` needs from the redeemer (ADR 0008). */
export type QuestVoteArgs = {
  config: QuestVoteEnforcerConfig
  questId: Hex
  entryOf: (termId: Hex) => Hex | undefined
  /** Required by a carried voice; the owner's path ignores them. */
  startsOn?: ScheduleWitness
  endsOn?: ScheduleWitness
}

export type VotesPlan = {
  multivault: Address
  curveId: bigint
  voices: VoiceVote[]
  /** Required as soon as a chain carries `QuestVoteEnforcer`. */
  quest?: QuestVoteArgs
}

/** Caveats whose enforcer reads no args: the step 1 self-delegation's and an expiry. */
const NO_ARGS = [FRAMEWORK.enforcers.allowedTargets, FRAMEWORK.enforcers.allowedMethods, FRAMEWORK.enforcers.timestamp]

/**
 * Every caveat of a chain with the args this execution needs: the quest, the
 * entries and, on a carried voice, the schedule witnesses on each
 * `QuestVoteEnforcer` link; nothing on the standard enforcers. Args are not
 * signed, so the delegations stay valid.
 */
function withArgs(chain: Delegation[], voice: { wallet: Address; delegated: boolean }, termIds: Hex[], quest: QuestVoteArgs | undefined) {
  return chain.map((link) => ({
    ...link,
    caveats: link.caveats.map((caveat) => {
      if (NO_ARGS.some((e) => isAddressEqual(e, caveat.enforcer))) return { ...caveat, args: '0x' as Hex }
      if (!quest || !isAddressEqual(quest.config.enforcer, caveat.enforcer)) {
        throw new Error(`Caveat ${caveat.enforcer} needs args this vote cannot give: pass the quest of a QuestVoteEnforcer deployment`)
      }
      if (!isAddressEqual(decodeQuestVoteTerms(caveat.terms)?.wallet ?? zeroAddress, voice.wallet)) {
        throw new Error(`The chain's QuestVoteEnforcer does not name the voice's wallet ${voice.wallet}`)
      }
      if (voice.delegated && (!quest.startsOn || !quest.endsOn)) {
        throw new Error('A carried voice needs the quest’s schedule witnesses')
      }
      const entryIds = termIds.map((termId) => {
        const entryId = quest.entryOf(termId)
        if (!entryId) throw new Error(`No entry known behind term ${termId}`)
        return entryId
      })
      const witnesses = voice.delegated ? { startsOn: quest.startsOn, endsOn: quest.endsOn } : {}
      return { ...caveat, args: encodeQuestVoteArgs({ questId: quest.questId, entryIds, ...witnesses }) }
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
 * A carried voice (its owner is not the redeemer) is one deposit execution,
 * no withdrawal, at most the lowest cap of its chain (ADRs 0004, 0005), and
 * shares no delegation with another carried voice of the call: the use flag
 * of the first would refuse the second.
 */
function assertCarried(voice: VoiceVote, quest: QuestVoteArgs | undefined, used: Set<string>): void {
  if (voice.redeems.length > 0) throw new Error(`A delegate deposits only: voice of ${voice.wallet} has withdrawals`)
  const cap = quest ? chainCap(voice.chain, quest.config) : null
  if (cap !== null && stakeOf(voice.deposits) > cap) {
    throw new Error(`A carried vote stays within its chain's cap per quest: voice of ${voice.wallet}`)
  }
  for (const link of voice.chain) {
    const hash = getDelegationHashOffchain(link).toLowerCase()
    if (used.has(hash)) throw new Error(`A delegation is used once per quest: ${hash} appears in two chains`)
    used.add(hash)
  }
}

/**
 * Builds a vote for every voice the wallet moves: one `redeemDelegations`,
 * one chain per execution, each executing on its root voting account and
 * crediting its root wallet. Voices go in the order given: the wallet's own
 * with its withdrawals before its stakes, each carried one as a single deposit.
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
    if (voice.redeems.length === 0 && voice.deposits.length === 0) continue
    const delegated = !isAddressEqual(voice.wallet, redeemer)
    if (delegated) assertCarried(voice, quest, used)
    for (const { termIds, execution } of voiceExecutions({ multivault, curveId }, voice)) {
      contexts.push(withArgs(voice.chain, { wallet: voice.wallet, delegated }, termIds, quest))
      executions.push(execution)
    }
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

/**
 * The wallet's own vote: withdrawals first, as the app's wallet transactions
 * do, so a flip clears its old side before staking the new one. A Quest
 * self-delegation needs `quest`; the step 1 one takes none (ADR 0013).
 */
export function buildVoteCall(plan: VotePlan & { quest?: QuestVoteArgs }): WalletCall & { data: Hex } {
  const { selfDelegation, multivault, wallet, curveId, redeems, deposits, quest } = plan
  return buildVotesCall({ multivault, curveId, quest, voices: [{ chain: [selfDelegation], wallet, redeems, deposits }] })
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
 * Simulates the vote with `eth_call` from the wallet: signature checks and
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

export type FundsCheck = { ok: true } | { ok: false; missing: bigint }

/**
 * Whether the voting account holds `stake`. The self-delegation carries no
 * spending cap (ADR 0003), so its balance is the only bound.
 */
export function checkVoteFunds({ balance, stake }: { balance: bigint; stake: bigint }): FundsCheck {
  return stake > balance ? { ok: false, missing: stake - balance } : { ok: true }
}
