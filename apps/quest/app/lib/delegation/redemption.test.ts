// @vitest-environment node
import {
  BaseError,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  parseAbi,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import { entryPoint07Abi } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it, vi } from 'vitest'

import { FRAMEWORK } from './framework'
import { questVoteEnforcerErrorsAbi } from './quest-vote-enforcer'
import { redeemThroughManager, simulateRedemption } from './redemption'
import { userOpHash, type PackedUserOp, type Submitter } from './user-operation'
import type { RedeemCall } from './vote'

const CHAIN_ID = 13579
const DM: Address = '0x9FC89E5804E90d7441150485919A6001657fA9d4'
const KEY = privateKeyToAccount(generatePrivateKey())
const DIGEST: Hex = `0x${'ab'.repeat(32)}`
const LINK: Hex = `0x${'d1'.repeat(32)}`
const CALL: RedeemCall = { to: FRAMEWORK.delegationManager, value: 0n, data: '0x1234abcd', redeemer: DM, callGasLimit: 1_500_000n }

const delegateLinkDisabled = encodeErrorResult({ abi: questVoteEnforcerErrorsAbi, errorName: 'DelegateLinkDisabled', args: [LINK] })
const disabledDelegation = encodeErrorResult({ abi: parseAbi(['error CannotUseADisabledDelegation()']), errorName: 'CannotUseADisabledDelegation' })

/** The chain at the network boundary: the simulated call (reverting with `revert` when given) and the DM's reads. */
function chain(revert?: Hex) {
  const call = vi.fn(async (_: { account: Address; to: Address; data: Hex; value: bigint }) => {
    if (revert) throw new BaseError('call reverted', { cause: Object.assign(new Error('raw'), { data: revert }) })
    return { data: '0x' as Hex }
  })
  const readContract = vi.fn(async ({ functionName }: { functionName: string }) => {
    if (functionName === 'getNonce') return 3n
    if (functionName === 'getPackedUserOperationTypedDataHash') return DIGEST
    throw new Error(`unexpected read ${functionName}`)
  })
  // the module reaches the chain through these two reads only
  return { client: { call, readContract } as unknown as Pick<PublicClient, 'call' | 'readContract'>, call, readContract }
}

/** A submitter whose transaction lands with the EntryPoint's events for the operation. */
function submitter(logs: (op: PackedUserOp) => Log[] = () => []) {
  const send = vi.fn(async ({ data }: { to: Address; data: Hex }) => {
    const { args } = decodeFunctionData({ abi: entryPoint07Abi, data })
    if (args === undefined || !Array.isArray(args[0])) throw new Error('not handleOps')
    const [op] = args[0] as readonly PackedUserOp[] // handleOps(ops, beneficiary)
    // a receipt carries more fields; the outcome reads status and logs
    const receipt = { status: 'success', logs: logs(op) } as unknown as TransactionReceipt
    return { hash: `0x${'77'.repeat(32)}` as Hex, receipt }
  })
  const s: Submitter = { address: KEY.address, send }
  return { submitter: s, send }
}

function operationEvent(op: PackedUserOp, success: boolean): Log {
  const event = entryPoint07Abi.find((item) => item.type === 'event' && item.name === 'UserOperationEvent')
  if (!event || event.type !== 'event') throw new Error('UserOperationEvent')
  const args = { userOpHash: userOpHash(CHAIN_ID, op), sender: op.sender, paymaster: '0x0000000000000000000000000000000000000000' } as const
  const topics = encodeEventTopics({ abi: [event], eventName: 'UserOperationEvent', args })
  const data = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }],
    [op.nonce, success, 0n, 100_000n],
  )
  // a log carries more fields; the outcome reads address, topics and data
  return { address: FRAMEWORK.entryPoint, topics, data } as unknown as Log
}

describe('simulateRedemption: the DelegationManager call as the DM makes it', () => {
  it('calls redeemDelegations on the DelegationManager with the DM as caller', async () => {
    const { client, call } = chain()
    expect(await simulateRedemption(client, CALL)).toEqual({ ok: true })
    expect(call).toHaveBeenCalledWith({ account: DM, to: FRAMEWORK.delegationManager, data: CALL.data, value: 0n })
  })

  it('surfaces DelegateLinkDisabled with the link hash and its cause (ADR 0039)', async () => {
    const { client } = chain(delegateLinkDisabled)
    expect(await simulateRedemption(client, CALL)).toEqual({
      ok: false,
      reason: `DelegateLinkDisabled(${LINK})`,
      message: 'The delegate revoked the delegation manager this delegation names: it must be signed again for the delegate’s new one.',
    })
  })

  it('surfaces CannotUseADisabledDelegation', async () => {
    const { client } = chain(disabledDelegation)
    expect(await simulateRedemption(client, CALL)).toEqual({
      ok: false,
      reason: 'CannotUseADisabledDelegation',
      message: 'This delegation was revoked.',
    })
  })
})

describe('redeemThroughManager: simulated, then a user operation the browser key signs and sends', () => {
  it('sends nothing when the simulation reverts, and returns the decoded reason', async () => {
    const { client, readContract } = chain(delegateLinkDisabled)
    const { submitter: s, send } = submitter()
    const result = await redeemThroughManager(client, { chainId: CHAIN_ID, call: CALL, key: KEY, submitter: s })
    expect(result).toEqual({ ok: false, reason: `DelegateLinkDisabled(${LINK})`, message: expect.any(String), hash: null })
    expect(send).not.toHaveBeenCalled()
    expect(readContract).not.toHaveBeenCalled()
  })

  it('runs the redemption as the DM’s user operation: sender the DM, callData the redemption, call gas from the plan', async () => {
    const { client } = chain()
    const { submitter: s, send } = submitter((op) => [operationEvent(op, true)])
    const result = await redeemThroughManager(client, { chainId: CHAIN_ID, call: CALL, key: KEY, submitter: s })
    expect(send).toHaveBeenCalledTimes(1)
    const [{ to, data }] = send.mock.calls[0]
    expect(to).toBe(FRAMEWORK.entryPoint)
    const { args } = decodeFunctionData({ abi: entryPoint07Abi, data })
    const [ops, beneficiary] = args as unknown as [readonly { sender: Address; nonce: bigint; callData: Hex; accountGasLimits: Hex; signature: Hex }[], Address] // handleOps(ops, beneficiary)
    expect(beneficiary).toBe(KEY.address)
    expect([ops[0].sender, ops[0].nonce, ops[0].callData]).toEqual([DM, 3n, CALL.data])
    expect(BigInt(ops[0].accountGasLimits) & ((1n << 128n) - 1n)).toBe(CALL.callGasLimit)
    expect(ops[0].signature).toBe(await KEY.sign({ hash: DIGEST }))
    expect(result).toEqual({ ok: true, hash: `0x${'77'.repeat(32)}` })
  })
})
