import { ExecutionMode, type Delegation } from '@metamask/smart-accounts-kit'
import {
  encodePermissionContexts,
  encodeSingleExecution,
} from '@metamask/smart-accounts-kit/utils'
import {
  BaseError,
  decodeErrorResult,
  encodeFunctionData,
  isHex,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'

import { multivaultV2Abi } from '../intuition/abi'
import { FRAMEWORK } from './framework'
import type { WalletCall } from './voting-account'

/**
 * The vote through the voting account: one `redeemDelegations` transaction
 * from the wallet moves the whole split (spec/plan/quest-delegation.md, ADR 0003).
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

/**
 * Builds the vote. `AllowedTargets` and `AllowedMethods` accept single-call
 * executions only, so the withdrawals and the stakes are two single executions, each redeeming the
 * same chain, in one `redeemDelegations` call: withdrawals first, as the
 * app's wallet transactions do, so a flip clears its old side before staking the new one.
 */
export function buildVoteCall(plan: VotePlan): WalletCall & { data: Hex } {
  const { selfDelegation, multivault, wallet, curveId, redeems, deposits } = plan
  const executions: Hex[] = []
  if (redeems.length > 0) {
    executions.push(
      encodeSingleExecution({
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
    )
  }
  if (deposits.length > 0) {
    executions.push(
      encodeSingleExecution({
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
    )
  }
  if (executions.length === 0) throw new Error('Nothing to vote')

  const contexts = encodePermissionContexts(executions.map(() => [selfDelegation]))
  return {
    to: FRAMEWORK.delegationManager,
    value: 0n,
    data: encodeFunctionData({
      abi: delegationManagerAbi,
      functionName: 'redeemDelegations',
      args: [contexts, executions.map(() => ExecutionMode.SingleDefault), executions],
    }),
  }
}

/**
 * Revert reasons a vote can meet: enforcers revert with `Error(string)`, the
 * DelegationManager and the voting account with custom errors (v1.3.0), the
 * MultiVault with `MultiVault_SenderNotApproved` when the approval is missing
 * (selector 0xd76f6ff8, seen on the fork).
 */
const revertAbi = parseAbi([
  'error MultiVault_SenderNotApproved()',
  'error Error(string reason)',
  'error CannotUseADisabledDelegation()',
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
])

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

/** A readable reason for a failed call: the decoded revert, else viem's message. */
function revertReason(error: unknown): string {
  const data = revertData(error)
  if (data) {
    try {
      const decoded = decodeErrorResult({ abi: revertAbi, data })
      if (decoded.errorName === 'Error') return String(decoded.args?.[0] ?? '')
      return decoded.args?.length ? `${decoded.errorName}(${decoded.args.join(', ')})` : decoded.errorName
    } catch {
      return `Reverted with ${data.slice(0, 10)}`
    }
  }
  if (error instanceof BaseError) return error.shortMessage
  return error instanceof Error ? error.message.split('\n')[0] : String(error)
}

export type Preflight = { ok: true } | { ok: false; reason: string }

/**
 * Simulates the vote with `eth_call` from the wallet: signature checks and
 * every enforcer run, nothing is spent, and a revert comes back with its
 * reason before the wallet is asked to sign.
 */
export async function preflightCall(client: PublicClient, wallet: Address, call: WalletCall): Promise<Preflight> {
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
 * spending cap (ADR 0003), so its balance is the only bound.
 */
export function checkVoteFunds({ balance, stake }: { balance: bigint; stake: bigint }): FundsCheck {
  return stake > balance ? { ok: false, missing: stake - balance } : { ok: true }
}
