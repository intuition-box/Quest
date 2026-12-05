// @vitest-environment node
import type { Delegation } from '@metamask/smart-accounts-kit'
import { decodePermissionContexts } from '@metamask/smart-accounts-kit/utils'
import {
  decodeFunctionData,
  getAddress,
  hexToBigInt,
  parseAbi,
  parseEther,
  sliceHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { carriedSplit, planDelegateVote, type CarriedVoice, type DelegateVoteInput } from './delegate-vote'
import type { QuestScopeConfig } from './quest-scope'
import { buildSelfDelegation } from './self-delegation'
import { buildRelay, buildVoiceDelegation, DELEGATED_CAST_CAP } from './voice-delegation'

// Placeholders: QuestScope is not deployed anywhere yet; never real ids.
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const CONFIG: QuestScopeConfig = {
  chainId: 13579,
  multivault: MULTIVAULT,
  questScope: '0x5555555555555555555555555555555555555555',
  collectionId: `0x${'c0'.repeat(32)}`,
}
const T1: Hex = `0x${'a1'.repeat(32)}`
const T2: Hex = `0x${'b2'.repeat(32)}`
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const ENTRY: Record<Hex, Hex> = { [T1]: `0x${'e1'.repeat(32)}`, [T2]: `0x${'e2'.repeat(32)}` }
const witness = { enforcer: CONFIG.questScope, questId: QUEST, entryOf: (termId: Hex) => ENTRY[termId] }
/** The vault's default curve in these tests: not 1, so a hardcoded curve would show. */
const DEFAULT_CURVE = 7n

const A = getAddress('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
const B = getAddress('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
const C = getAddress('0xcccccccccccccccccccccccccccccccccccccccc')
const D = getAddress('0xdddddddddddddddddddddddddddddddddddddddd')
const E = getAddress('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
const va = (n: string): Address => getAddress(`0x${n.repeat(20)}`)

const sign = (d: Delegation, n: string): Delegation => ({ ...d, signature: `0x${n.repeat(65)}` })
const voiceTo = (owner: Address, ownerVa: Address, delegate: Address, n: string) =>
  sign(
    buildVoiceDelegation({
      chainId: 13579,
      ownerVotingAccount: ownerVa,
      ownerWallet: owner,
      delegateWallet: delegate,
      questScope: CONFIG,
    }),
    n,
  )

// C votes: its own voice, A's (delegated to C), D's (delegated to B, relayed to C), E's (already cast)
const own = sign(
  buildSelfDelegation({ chainId: 13579, votingAccount: va('c0'), wallet: C, multivault: MULTIVAULT, questScope: CONFIG }),
  '01',
)
const aToC = voiceTo(A, va('a0'), C, '02')
const dToB = voiceTo(D, va('d0'), B, '03')
const bRelaysD = sign(buildRelay({ chainId: 13579, carrierWallet: B, nextWallet: C, parent: dToB, questScope: CONFIG }), '04')
const eToC = voiceTo(E, va('e0'), C, '05')

const castable = { castable: true } as const
const carried: CarriedVoice[] = [
  { chain: [aToC], wallet: A, castability: castable },
  { chain: [bRelaysD, dToB], wallet: D, castability: castable },
  { chain: [eToC], wallet: E, castability: { castable: false, reason: 'already-cast' } },
]

/**
 * Vault reads at the network boundary: the default curve, 100 shares held,
 * deposit previews from `curve` (at par unless a test gives a bonding curve),
 * fees in basis points of 10 000 (none unless a test gives them).
 */
const vault = (
  curve: (assets: bigint) => bigint = (assets) => assets,
  fees = { entryFee: 0n, exitFee: 0n, protocolFee: 0n },
) =>
  ({
    readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
      if (functionName === 'getBondingCurveConfig') return { registry: va('99'), defaultCurveId: DEFAULT_CURVE }
      if (functionName === 'getVaultFees') return fees
      if (functionName === 'getGeneralConfig') return { feeDenominator: 10_000n }
      if (functionName === 'maxRedeem') return 100n
      if (functionName === 'previewRedeem') return [args?.[2], args?.[2]]
      if (functionName === 'previewDeposit') return [curve(args?.[2] as bigint), args?.[2]] // assets is the third argument
      throw new Error(`unexpected read ${functionName}`)
    }),
  }) as unknown as PublicClient // only `readContract` is reached

const input = (over: Partial<DelegateVoteInput> = {}): DelegateVoteInput => ({
  multivault: MULTIVAULT,
  wallet: C,
  selfDelegation: own,
  slippageBps: 0n,
  redeems: [],
  deposits: [
    { termId: T1, assets: parseEther('0.3') },
    { termId: T2, assets: parseEther('0.1') },
  ],
  carried,
  questScope: witness,
  ...over,
})

const managerAbi = parseAbi([
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

/** Each execution of the call: the chain's root delegator, and the vault call it makes. */
const executionsOf = (data: Hex) => {
  const { args } = decodeFunctionData({ abi: managerAbi, data })
  const chains = decodePermissionContexts([...args[0]])
  return args[2].map((execution, i) => {
    const vaultCall = decodeFunctionData({ abi: multivaultV2Abi, data: sliceHex(execution, 52) })
    return {
      root: getAddress(chains[i][chains[i].length - 1].delegator),
      value: hexToBigInt(sliceHex(execution, 20, 52)),
      functionName: vaultCall.functionName,
      args: vaultCall.args as readonly unknown[], // the batch methods' argument tuple
    }
  })
}

describe('carriedSplit: a carried voice repeats the delegate’s split, capped at 1 TRUST (ADR 0052)', () => {
  it('keeps the delegate’s amounts when they total 1 TRUST or less', () => {
    const split = [
      { termId: T1, assets: parseEther('0.6') },
      { termId: T2, assets: parseEther('0.4') },
    ]
    expect(carriedSplit(split)).toEqual({ deposits: split, scaled: false })
  })

  it('scales a split above 1 TRUST down to 1 TRUST, keeping its percentages, never above the cap', () => {
    const { deposits, scaled } = carriedSplit([
      { termId: T1, assets: parseEther('1') },
      { termId: T2, assets: parseEther('0.5') },
    ])
    expect(scaled).toBe(true)
    expect(deposits).toEqual([
      { termId: T1, assets: 666_666_666_666_666_666n },
      { termId: T2, assets: 333_333_333_333_333_333n },
    ])
    expect(deposits.reduce((s, d) => s + d.assets, 0n)).toBeLessThanOrEqual(DELEGATED_CAST_CAP)
  })

  it('drops a line that scales to nothing', () => {
    const { deposits } = carriedSplit([
      { termId: T1, assets: 1n },
      { termId: T2, assets: parseEther('10') },
    ])
    expect(deposits).toEqual([{ termId: T2, assets: DELEGATED_CAST_CAP * parseEther('10') / (parseEther('10') + 1n) }])
  })
})

describe('planDelegateVote: a delegate’s vote casts every castable voice it carries (ADR 0052)', () => {
  it('casts its own voice and every castable carried voice in one redeemDelegations, each with the same split', async () => {
    const plan = await planDelegateVote(vault(), input())
    const executions = executionsOf(plan.call.data)
    expect(executions.map((e) => e.root)).toEqual([va('c0'), va('a0'), va('d0')])
    for (const e of executions) {
      expect(e.functionName).toBe('depositBatch')
      expect(e.args[2]).toEqual([parseEther('0.3'), parseEther('0.1')].map(() => DEFAULT_CURVE))
      expect(e.args[3]).toEqual([parseEther('0.3'), parseEther('0.1')])
    }
    // each carried voice credits its owner
    expect(executions.map((e) => e.args[0])).toEqual([C, A, D])
    expect(plan.casts.map((c) => [c.wallet, c.scaled])).toEqual([
      [A, false],
      [D, false],
    ])
  })

  it('leaves out only the voices that cannot be cast, saying why', async () => {
    const plan = await planDelegateVote(vault(), input())
    expect(plan.notCast).toEqual([{ wallet: E, reason: 'already-cast' }])
  })

  it('takes no exclusion: a delegate cannot leave a castable voice out', async () => {
    const plan = await planDelegateVote(
      vault(),
      // @ts-expect-error ADR 0052: there is no way to exclude a voice
      { ...input(), exclude: [A] },
    )
    expect(plan.casts.map((c) => c.wallet)).toEqual([A, D])
  })

  it('returns the scaled amounts of each carried voice before signing when the split is above 1 TRUST', async () => {
    const plan = await planDelegateVote(
      vault(),
      input({
        deposits: [
          { termId: T1, assets: parseEther('1') },
          { termId: T2, assets: parseEther('0.5') },
        ],
      }),
    )
    for (const cast of plan.casts) {
      expect(cast.scaled).toBe(true)
      expect(cast.deposits.map((d) => d.assets)).toEqual([666_666_666_666_666_666n, 333_333_333_333_333_333n])
    }
    const [ownStake, ...carriedStakes] = executionsOf(plan.call.data)
    expect(ownStake.value).toBe(parseEther('1.5'))
    for (const e of carriedStakes) expect(e.value).toBe(999_999_999_999_999_999n)
  })

  it('deposits on the vault’s default curve, read live, withdrawals of its own voice included', async () => {
    const client = vault()
    const plan = await planDelegateVote(client, input({ redeems: [{ termId: T1, shares: 'max' }] }))
    expect(plan.curveId).toBe(DEFAULT_CURVE)
    expect(client.readContract).toHaveBeenCalledWith(expect.objectContaining({ functionName: 'getBondingCurveConfig' }))
    const [withdraw] = executionsOf(plan.call.data)
    expect(withdraw.functionName).toBe('redeemBatch')
    expect(withdraw.args[2]).toEqual([DEFAULT_CURVE])
  })

  it('bounds each carried deposit by the shares it gets after the deposits before it on the same term', async () => {
    // a bonding curve: shares are not proportional to assets, so order within the call matters
    const curve = (assets: bigint) => (assets * assets) / parseEther('1')
    const plan = await planDelegateVote(
      vault(curve),
      input({ slippageBps: 100n, deposits: [{ termId: T1, assets: parseEther('0.3') }] }),
    )
    const floor = (shares: bigint) => (shares * 9_900n) / 10_000n
    expect(plan.own.deposits[0].minShares).toBe(floor(curve(parseEther('0.3'))))
    // A's deposit lands after C's own 0.3, D's after both
    expect(plan.casts.map((c) => c.deposits[0].minShares)).toEqual([
      floor(curve(parseEther('0.6')) - curve(parseEther('0.3'))),
      floor(curve(parseEther('0.9')) - curve(parseEther('0.6'))),
    ])
  })

  it('lowers each carried floor by the entry fee the deposits before it leave in the vault', async () => {
    // 1% entry fee, 1% protocol fee: each earlier deposit can raise the share price by up to 9 900 / 9 800
    const fees = { entryFee: 100n, exitFee: 100n, protocolFee: 100n }
    const plan = await planDelegateVote(
      vault(undefined, fees),
      input({ slippageBps: 100n, deposits: [{ termId: T1, assets: parseEther('0.3') }] }),
    )
    const floor = (shares: bigint) => (shares * 9_900n) / 10_000n
    const lift = (shares: bigint, deposits: number) => {
      let out = shares
      for (let i = 0; i < deposits; i++) out = (out * 9_800n) / 9_900n
      return out
    }
    expect(plan.own.deposits[0].minShares).toBe(floor(parseEther('0.3')))
    expect(plan.casts.map((c) => c.deposits[0].minShares)).toEqual([
      floor(lift(parseEther('0.3'), 1)),
      floor(lift(parseEther('0.3'), 2)),
    ])
  })

  it('casts a voice once when two chains carry it, the first given', async () => {
    const twice = [...carried, { chain: [voiceTo(A, va('a0'), C, '06')], wallet: A, castability: castable }]
    const plan = await planDelegateVote(vault(), input({ carried: twice }))
    expect(plan.casts.map((c) => c.wallet)).toEqual([A, D])
    expect(plan.casts[0].chain).toEqual([aToC])
    expect(plan.notCast).toContainEqual({ wallet: A, reason: 'carried-twice' })
  })

  it('casts no carried voice when the delegate’s own vote stakes nothing, and says so for each', async () => {
    const plan = await planDelegateVote(vault(), input({ deposits: [], redeems: [{ termId: T1, shares: 'max' }] }))
    expect(plan.casts).toEqual([])
    expect(plan.notCast).toEqual([
      { wallet: A, reason: 'no-split' },
      { wallet: D, reason: 'no-split' },
      { wallet: E, reason: 'already-cast' },
    ])
    expect(executionsOf(plan.call.data).map((e) => e.root)).toEqual([va('c0')])
  })

  it('refuses a carried voice that is the delegate’s own', async () => {
    await expect(
      planDelegateVote(vault(), input({ carried: [{ chain: [own], wallet: C, castability: castable }] })),
    ).rejects.toThrow(/own voice/)
  })
})
