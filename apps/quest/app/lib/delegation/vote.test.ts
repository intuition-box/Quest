// @vitest-environment node
import { ExecutionMode } from '@metamask/smart-accounts-kit'
import { decodePermissionContexts } from '@metamask/smart-accounts-kit/utils'
import {
  BaseError,
  decodeFunctionData,
  encodeErrorResult,
  parseAbi,
  parseEther,
  sliceHex,
  hexToBigInt,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { FRAMEWORK } from './framework'
import { buildSelfDelegation, type SignedDelegation } from './self-delegation'
import { buildVoteCall, checkVoteFunds, preflightCall, resolveVoteLines } from './vote'

const MULTIVAULT: Address = '0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6'
const VA: Address = '0x3333333333333333333333333333333333333333'
const WALLET: Address = '0x1111111111111111111111111111111111111111'
const T1: Hex = `0x${'a1'.repeat(32)}`
const T2: Hex = `0x${'b2'.repeat(32)}`
const T3: Hex = `0x${'c3'.repeat(32)}`

const managerAbi = parseAbi([
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

const selfDelegation: SignedDelegation = {
  ...buildSelfDelegation({ chainId: 13579, votingAccount: VA, wallet: WALLET, multivault: MULTIVAULT }),
  signature: `0x${'11'.repeat(65)}`,
  hash: `0x${'22'.repeat(32)}`,
}

/** ERC-7579 single execution: target (20) | value (32) | calldata. */
const decodeSingle = (execution: Hex) => ({
  target: sliceHex(execution, 0, 20),
  value: hexToBigInt(sliceHex(execution, 20, 52)),
  callData: sliceHex(execution, 52),
})

const decodeVote = (data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi: managerAbi, data })
  expect(functionName).toBe('redeemDelegations')
  const [contexts, modes, executions] = args
  return {
    chains: decodePermissionContexts([...contexts]),
    modes,
    executions: executions.map(decodeSingle),
  }
}

describe('buildVoteCall', () => {
  const plan = {
    selfDelegation,
    multivault: MULTIVAULT,
    wallet: WALLET,
    curveId: 1n,
    redeems: [{ termId: T1, shares: 10n, minAssets: 9n }],
    deposits: [
      { termId: T2, assets: parseEther('0.3'), minShares: 1n },
      { termId: T3, assets: parseEther('0.2'), minShares: 2n },
    ],
  }

  it('is one redeemDelegations call to the DelegationManager, sent by the wallet', () => {
    const call = buildVoteCall(plan)
    expect(call.to).toBe(FRAMEWORK.delegationManager)
    expect(call.value).toBe(0n)
  })

  it('moves the whole split, FOR and AGAINST, withdrawals first (G1)', () => {
    const { chains, modes, executions } = decodeVote(buildVoteCall(plan).data)
    // each execution redeems the wallet's own voice: the chain [self-delegation]
    expect(chains).toHaveLength(2)
    for (const chain of chains) {
      expect(chain).toHaveLength(1)
      expect(chain[0].delegator).toBe(VA)
      expect(chain[0].delegate).toBe(WALLET)
      expect(chain[0].signature).toBe(selfDelegation.signature)
    }
    // the standard enforcers accept single-call executions only (ADR 0013)
    expect(modes).toEqual([ExecutionMode.SingleDefault, ExecutionMode.SingleDefault])

    const [withdraw, stake] = executions
    expect(withdraw.target.toLowerCase()).toBe(MULTIVAULT.toLowerCase())
    expect(withdraw.value).toBe(0n)
    const r = decodeFunctionData({ abi: multivaultV2Abi, data: withdraw.callData })
    expect(r.functionName).toBe('redeemBatch')
    expect(r.args).toEqual([WALLET, [T1], [1n], [10n], [9n]])

    expect(stake.target.toLowerCase()).toBe(MULTIVAULT.toLowerCase())
    expect(stake.value).toBe(parseEther('0.5'))
    const d = decodeFunctionData({ abi: multivaultV2Abi, data: stake.callData })
    expect(d.functionName).toBe('depositBatch')
    expect(d.args).toEqual([
      WALLET,
      [T2, T3],
      [1n, 1n],
      [parseEther('0.3'), parseEther('0.2')],
      [1n, 2n],
    ])
  })

  it('credits every deposit and redemption to the wallet, never the voting account', () => {
    const { executions } = decodeVote(buildVoteCall(plan).data)
    for (const e of executions) {
      const { args } = decodeFunctionData({ abi: multivaultV2Abi, data: e.callData })
      expect(args?.[0]).toBe(WALLET)
    }
  })

  it('sends a deposit-only vote as one execution', () => {
    const { executions } = decodeVote(buildVoteCall({ ...plan, redeems: [] }).data)
    expect(executions).toHaveLength(1)
  })

  it('refuses an empty vote', () => {
    expect(() => buildVoteCall({ ...plan, redeems: [], deposits: [] })).toThrow(/Nothing to vote/)
  })
})

describe('checkVoteFunds', () => {
  it('passes when the voting account holds the stake', () => {
    expect(checkVoteFunds({ balance: parseEther('1'), stake: parseEther('0.5') })).toEqual({ ok: true })
  })

  it('names the shortfall when the voting account holds too little', () => {
    expect(checkVoteFunds({ balance: parseEther('0.2'), stake: parseEther('0.5') })).toEqual({
      ok: false,
      missing: parseEther('0.3'),
    })
  })

  it('sets no total limit: past votes do not count against the next (ADR 0021)', () => {
    expect(checkVoteFunds({ balance: parseEther('5'), stake: parseEther('3') })).toEqual({ ok: true })
  })
})

describe('resolveVoteLines', () => {
  /** Vault reads at the network boundary: 100 shares held, previews at par. */
  const vault = () =>
    ({
      readContract: vi.fn(async ({ functionName, args }: { functionName: string; args: readonly unknown[] }) => {
        if (functionName === 'maxRedeem') return 100n
        if (functionName === 'previewRedeem') return [args[2], args[2]]
        if (functionName === 'previewDeposit') return [args[2], args[2]]
        throw new Error(`unexpected read ${functionName}`)
      }),
    }) as unknown as PublicClient & { readContract: ReturnType<typeof vi.fn> } // only `readContract` is reached

  const base = { multivault: MULTIVAULT, wallet: WALLET, curveId: 1n, slippageBps: 100n }

  it('reads "max" as the wallet’s whole position and caps larger asks at it', async () => {
    const client = vault()
    const { redeems } = await resolveVoteLines(client, {
      ...base,
      redeems: [
        { termId: T1, shares: 'max' },
        { termId: T2, shares: 500n },
      ],
      deposits: [],
    })
    expect(redeems.map((r) => r.shares)).toEqual([100n, 100n])
    // the position is the wallet's, not the voting account's
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: 'maxRedeem', args: [WALLET, T1, 1n] }),
    )
  })

  it('bounds slippage from the vault previews, never zero', async () => {
    const { redeems, deposits } = await resolveVoteLines(vault(), {
      ...base,
      redeems: [{ termId: T1, shares: 50n }],
      deposits: [{ termId: T2, assets: 1000n }],
    })
    expect(redeems).toEqual([{ termId: T1, shares: 50n, minAssets: 49n }])
    expect(deposits).toEqual([{ termId: T2, assets: 1000n, minShares: 990n }])
  })

  it('drops withdrawals with nothing to withdraw', async () => {
    const client = {
      readContract: vi.fn(async () => 0n),
    } as unknown as PublicClient // only `readContract` is reached
    const { redeems } = await resolveVoteLines(client, { ...base, redeems: [{ termId: T1, shares: 'max' }], deposits: [] })
    expect(redeems).toEqual([])
  })
})

/** A client whose `eth_call` reverts with `data`, as viem surfaces it. */
const revertingClient = (data: Hex) =>
  ({
    call: async () => {
      throw new BaseError('call reverted', { cause: Object.assign(new Error('raw'), { data }) })
    },
  }) as unknown as PublicClient // only `call` is reached

describe('preflightCall', () => {
  const call = { to: FRAMEWORK.delegationManager, data: '0x1234' as Hex, value: 0n }

  it('passes when the simulation succeeds', async () => {
    const client = { call: async () => ({ data: '0x' }) } as unknown as PublicClient // only `call` is reached
    expect(await preflightCall(client, WALLET, call)).toEqual({ ok: true })
  })

  it('surfaces the enforcer revert reason', async () => {
    const reason = 'AllowedMethodsEnforcer:method-not-allowed'
    const data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: [reason] })
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({ ok: false, reason })
  })

  it('names a framework custom error', async () => {
    const data = encodeErrorResult({
      abi: parseAbi(['error CannotUseADisabledDelegation()']),
      errorName: 'CannotUseADisabledDelegation',
    })
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: 'CannotUseADisabledDelegation',
    })
  })
})
