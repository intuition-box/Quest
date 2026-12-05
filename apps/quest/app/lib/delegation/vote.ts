import { ExecutionMode, type Delegation } from '@metamask/smart-accounts-kit'
import {
  encodePermissionContexts,
  encodeSingleExecution,
} from '@metamask/smart-accounts-kit/utils'
import {
  BaseError,
  decodeErrorResult,
  encodeFunctionData,
  getAddress,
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
import { decodeQuestScopeTerms, encodeQuestScopeArgs } from './quest-scope'
import { questScopeErrorsAbi } from './quest-scope-abi'
import { DELEGATED_CAST_CAP } from './voice-delegation'
import type { WalletCall } from './voting-account'

/**
 * The vote through the voting account: one `redeemDelegations` transaction
 * from the wallet moves the whole split (spec ch. 5.2, goal G1, ADR 0013).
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
  client: PublicClient,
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

/** The withdrawals then the stakes of one voice: two single executions at most (ADR 0013). */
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

/**
 * Builds the vote. `AllowedTargets` and `AllowedMethods` accept single-call
 * executions only, so the withdrawals and the stakes are two single executions, each redeeming the
 * same chain, in one `redeemDelegations` call: withdrawals first, as the
 * app's wallet transactions do, so a flip clears its old side before staking the new one.
 */
export function buildVoteCall(plan: VotePlan): WalletCall & { data: Hex } {
  const { selfDelegation, multivault, wallet, curveId, redeems, deposits } = plan
  return buildVotesCall({ multivault, curveId, voices: [{ chain: [selfDelegation], wallet, redeems, deposits }] })
}

/** One voice the wallet moves: its chain and its own split. */
export type VoiceVote = {
  /**
   * Leaf to root: `[self-delegation]` for the wallet's own voice, `[A → B]`
   * for a voice delegated to it, `[B → C relay, A → B]` for a relayed one.
   */
  chain: Delegation[]
  /** The voice's owner, the chain's root wallet: receiver of every deposit and redemption. */
  wallet: Address
  redeems: RedeemLine[]
  deposits: DepositLine[]
}

/** What `QuestScope` needs from the redeemer: the quest, and the entry atom behind each term id. */
export type QuestScopeWitness = {
  /** The deployed `QuestScope`, to find its caveat on each link. */
  enforcer: Address
  questId: Hex
  entryOf: (termId: Hex) => Hex | undefined
}

export type VotesPlan = {
  multivault: Address
  curveId: bigint
  voices: VoiceVote[]
  /** Required as soon as a chain carries `QuestScope`. */
  questScope?: QuestScopeWitness
}

/**
 * Every caveat of a chain with the args this execution needs: the
 * `QuestScope` witness on each link that carries it (the root, ADR 0046,
 * 0048), nothing on the standard enforcers. Args are not signed, so the
 * delegations stay valid.
 */
function withArgs(
  chain: Delegation[],
  wallet: Address,
  termIds: Hex[],
  witness: QuestScopeWitness | undefined,
): Delegation[] {
  const standard = [FRAMEWORK.enforcers.allowedTargets, FRAMEWORK.enforcers.allowedMethods, FRAMEWORK.enforcers.valueLte]
  return chain.map((link) => ({
    ...link,
    caveats: link.caveats.map((caveat) => {
      if (standard.some((e) => isAddressEqual(e, caveat.enforcer))) return { ...caveat, args: '0x' }
      if (!witness || !isAddressEqual(witness.enforcer, caveat.enforcer)) {
        throw new Error(`Caveat ${caveat.enforcer} needs args this vote cannot give: pass the QuestScope witness`)
      }
      if (!isAddressEqual(decodeQuestScopeTerms(caveat.terms)?.wallet ?? zeroAddress, wallet)) {
        throw new Error(`The chain's QuestScope does not name the voice's wallet ${wallet}`)
      }
      const entryIds = termIds.map((termId) => {
        const entryId = witness.entryOf(termId)
        if (!entryId) throw new Error(`No entry known behind term ${termId}`)
        return entryId
      })
      return { ...caveat, args: encodeQuestScopeArgs(witness.questId, entryIds) }
    }),
  }))
}

/**
 * A carried voice (its owner is not the redeemer) is one deposit execution
 * (ADR 0042) of at most 1 TRUST (`ValueLte`, ADR 0046), with no withdrawal
 * (ADR 0041), cast once per call: its cast flag would refuse a second one.
 */
function assertDelegatedCast(voice: VoiceVote, cast: Set<Address>): void {
  if (voice.redeems.length > 0) throw new Error(`A delegate deposits only: voice of ${voice.wallet} has withdrawals`)
  if (stakeOf(voice.deposits) > DELEGATED_CAST_CAP) {
    throw new Error(`A delegated cast carries at most 1 TRUST: voice of ${voice.wallet}`)
  }
  const owner = getAddress(voice.wallet)
  if (cast.has(owner)) throw new Error(`A carried voice is cast once per quest: ${owner} appears twice`)
  cast.add(owner)
}

/**
 * Builds a vote for every voice the wallet holds: one `redeemDelegations`, one
 * chain per execution, each executing on its root voting account and
 * crediting its root wallet (spec ch. 5.2, G2, ADR 0035). Voices go in the
 * order given: the wallet's own with its withdrawals before its stakes, each
 * carried one as a single capped deposit.
 */
export function buildVotesCall(plan: VotesPlan): WalletCall & { data: Hex } {
  const { multivault, curveId, voices, questScope } = plan
  const redeemer = voices[0]?.chain[0]?.delegate
  const contexts: Delegation[][] = []
  const executions: Hex[] = []
  const cast = new Set<Address>()
  for (const voice of voices) {
    if (voice.chain.length === 0) throw new Error('A voice needs a delegation chain')
    if (!redeemer || !isAddressEqual(voice.chain[0].delegate, redeemer)) {
      throw new Error('Every chain of one vote must be redeemed by the same wallet')
    }
    if (voice.redeems.length === 0 && voice.deposits.length === 0) continue
    if (!isAddressEqual(voice.wallet, redeemer)) assertDelegatedCast(voice, cast)
    for (const { termIds, execution } of voiceExecutions({ multivault, curveId }, voice)) {
      contexts.push(withArgs(voice.chain, voice.wallet, termIds, questScope))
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
 * Revert reasons a vote or a revocation can meet: enforcers revert with
 * `Error(string)`, the DelegationManager and the voting account with custom
 * errors (v1.3.0), `QuestScope` with its own (`quest-scope-abi.ts`), the
 * MultiVault with `MultiVault_SenderNotApproved` when the approval is missing
 * (selector 0xd76f6ff8, seen on the fork).
 */
const revertAbi = [...questScopeErrorsAbi, ...parseAbi([
  'error MultiVault_SenderNotApproved()',
  'error Error(string reason)',
  'error CannotUseADisabledDelegation()',
  'error AlreadyDisabled()',
  'error InvalidAuthority()',
  'error InvalidDelegate()',
  'error InvalidDelegator()',
  'error InvalidEOASignature()',
  'error InvalidERC1271Signature()',
  'error EmptySignature()',
  'error BatchDataLengthMismatch()',
  'error NotDelegationManager()',
  'error UnsupportedCallType(bytes1 callType)',
  'error UnsupportedExecType(bytes1 execType)',
])]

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

/** A readable reason for a revert payload: the decoded error, else its selector. */
export function decodeRevert(data: Hex): string {
  try {
    const decoded = decodeErrorResult({ abi: revertAbi, data })
    if (decoded.errorName === 'Error') return String(decoded.args?.[0] ?? '')
    return decoded.args?.length ? `${decoded.errorName}(${decoded.args.join(', ')})` : decoded.errorName
  } catch {
    return `Reverted with ${data.slice(0, 10)}`
  }
}

/** A readable reason for a failed call: the decoded revert, else viem's message. */
function revertReason(error: unknown): string {
  const data = revertData(error)
  if (data) return decodeRevert(data)
  if (error instanceof BaseError) return error.shortMessage
  return error instanceof Error ? error.message.split('\n')[0] : String(error)
}

export type Preflight = { ok: true } | { ok: false; reason: string }

/**
 * Simulates the vote with `eth_call` from the wallet: signature checks and
 * every enforcer run, nothing is spent, and a revert comes back with its
 * reason before the wallet is asked to sign.
 */
export async function preflightCall(
  client: Pick<PublicClient, 'call'>,
  wallet: Address,
  call: WalletCall,
): Promise<Preflight> {
  try {
    await client.call({ account: wallet, to: call.to, data: call.data, value: call.value })
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: revertReason(error) }
  }
}

export type FundsCheck = { ok: true } | { ok: false; missing: bigint }

/**
 * Whether the voting account holds `stake`. The self-delegation carries no
 * spending cap (ADR 0021), so its balance is the only bound.
 */
export function checkVoteFunds({ balance, stake }: { balance: bigint; stake: bigint }): FundsCheck {
  return stake > balance ? { ok: false, missing: stake - balance } : { ok: true }
}
