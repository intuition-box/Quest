// @vitest-environment node
import { ExecutionMode } from '@metamask/smart-accounts-kit'
import { type Delegation } from '@metamask/smart-accounts-kit'
import { decodePermissionContexts, getDelegationHashOffchain } from '@metamask/smart-accounts-kit/utils'
import {
  BaseError,
  getAddress,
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
import { buildDelegation, buildRelay } from './delegations'
import { encodeQuestVoteArgs, questVoteEnforcerErrorsAbi, type QuestVoteEnforcerConfig } from './quest-vote-enforcer'
import { buildQuestSelfDelegation, buildSelfDelegation, type SignedDelegation } from './self-delegation'
import { buildVoteCall, buildVotesCall, checkVoteFunds, preflightCall, resolveVoteLines } from './vote'

const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
/** 2026-12-05T00:00:00Z: when the test delegations are signed. */
const SIGNED = 1_796_428_800n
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

  it('moves the whole split, FOR and AGAINST, withdrawals first', () => {
    const { chains, modes, executions } = decodeVote(buildVoteCall(plan).data)
    // each execution redeems the wallet's own voice: the chain [self-delegation]
    expect(chains).toHaveLength(2)
    for (const chain of chains) {
      expect(chain).toHaveLength(1)
      expect(chain[0].delegator).toBe(VA)
      expect(chain[0].delegate).toBe(WALLET)
      expect(chain[0].signature).toBe(selfDelegation.signature)
    }
    // the standard enforcers accept single-call executions only (ADR 0003)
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

  it('sets no total limit: past votes do not count against the next (ADR 0003)', () => {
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
    const reason = 'TimestampEnforcer:expired-delegation'
    const data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: [reason] })
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason,
      message: 'This delegation has expired.',
    })
  })

  it('names a framework custom error', async () => {
    const data = encodeErrorResult({
      abi: parseAbi(['error CannotUseADisabledDelegation()']),
      errorName: 'CannotUseADisabledDelegation',
    })
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: 'CannotUseADisabledDelegation',
      message: 'This delegation was revoked.',
    })
  })

  it('names a QuestVoteEnforcer error with its arguments: a delegation already used on the quest (ADR 0004)', async () => {
    const quest: Hex = `0x${'0a'.repeat(32)}`
    const hash: Hex = `0x${'d1'.repeat(32)}`
    const data = encodeErrorResult({ abi: questVoteEnforcerErrorsAbi, errorName: 'DelegationAlreadyUsed', args: [hash, quest] })
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: `DelegationAlreadyUsed(${hash}, ${quest})`,
      message: 'This delegation was already used on this quest.',
    })
  })

  it('keeps the reason as the message when the revert speaks for itself', async () => {
    const data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['out of gas'] })
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: 'out of gas',
      message: 'out of gas',
    })
  })
})

describe('buildVotesCall: one chain per voice the wallet votes (ADRs 0005, 0006)', () => {
  // Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
  const CONFIG: QuestVoteEnforcerConfig = {
    chainId: 13579,
    multivault: MULTIVAULT,
    enforcer: '0x5555555555555555555555555555555555555555',
    collectionId: `0x${'c0'.repeat(32)}`,
    bestOfId: `0x${'b0'.repeat(32)}`,
    startsOnId: `0x${'51'.repeat(32)}`,
    endsOnId: `0x${'e0'.repeat(32)}`,
  }
  const QUEST: Hex = `0x${'0a'.repeat(32)}`
  const ENTRY: Record<Hex, Hex> = { [T1]: `0x${'e1'.repeat(32)}`, [T2]: `0x${'e2'.repeat(32)}`, [T3]: `0x${'e3'.repeat(32)}` }
  const ADMIN: Address = '0x9999999999999999999999999999999999999999'
  const startsOn = { timestamp: '1796688000', admin: ADMIN }
  const endsOn = { timestamp: '1797292799', admin: ADMIN }
  const quest = { config: CONFIG, questId: QUEST, entryOf: (termId: Hex) => ENTRY[termId], startsOn, endsOn }

  const A = getAddress('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
  const B = getAddress('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
  const C = getAddress('0xcccccccccccccccccccccccccccccccccccccccc')
  const D = getAddress('0xdddddddddddddddddddddddddddddddddddddddd')
  const VA_A: Address = '0xa0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0'
  const VA_C: Address = '0xc0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0'
  const VA_D: Address = '0xd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0'

  const signed = (d: Delegation, n: string): SignedDelegation => ({
    ...d,
    signature: `0x${n.repeat(65)}`,
    hash: getDelegationHashOffchain(d),
  })
  // C's own voice, A's voice delegated to C (cap 1), D's voice relayed by B to C (cap 0.5)
  const own = signed(buildQuestSelfDelegation({ config: CONFIG, votingAccount: VA_C, wallet: C }), '01')
  const aToC = signed(
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: VA_A,
      ownerWallet: A,
      delegateWallet: C,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther('1'),
      signedAt: SIGNED,
      expiresAt: 1_900_000_000n,
    }),
    '02',
  )
  const dToB = signed(
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: VA_D,
      ownerWallet: D,
      delegateWallet: B,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther('2'),
      signedAt: SIGNED,
    }),
    '03',
  )
  const bToC = signed(
    buildRelay({ config: CONFIG, parent: dToB, carrierWallet: B, nextWallet: C, domainId: QUEST, capPerQuest: parseEther('0.5'), signedAt: SIGNED, questEnd: SIGNED + 86_400n }),
    '04',
  )

  const plan = {
    multivault: MULTIVAULT,
    curveId: 1n,
    quest,
    voices: [
      {
        chain: [own],
        wallet: C,
        redeems: [{ termId: T1, shares: 10n, minAssets: 9n }],
        deposits: [{ termId: T2, assets: parseEther('3'), minShares: 1n }],
      },
      { chain: [aToC], wallet: A, redeems: [], deposits: [{ termId: T3, assets: parseEther('0.2'), minShares: 2n }] },
      {
        chain: [bToC, dToB],
        wallet: D,
        redeems: [],
        deposits: [
          { termId: T2, assets: parseEther('0.1'), minShares: 3n },
          { termId: T1, assets: parseEther('0.4'), minShares: 4n },
        ],
      },
    ],
  }

  const ownArgs = (termIds: Hex[]) => encodeQuestVoteArgs({ questId: QUEST, entryIds: termIds.map((t) => ENTRY[t]) })
  const delegatedArgs = (termIds: Hex[]) =>
    encodeQuestVoteArgs({ questId: QUEST, entryIds: termIds.map((t) => ENTRY[t]), startsOn, endsOn })

  it('sends every voice in one redeemDelegations, each chain leaf to root', () => {
    const call = buildVotesCall(plan)
    expect(call.to).toBe(FRAMEWORK.delegationManager)
    expect(call.value).toBe(0n)
    const { chains, modes } = decodeVote(call.data)
    expect(chains.map((chain) => chain.map((link) => link.signature))).toEqual([
      [own.signature],
      [own.signature],
      [aToC.signature],
      [bToC.signature, dToB.signature],
    ])
    expect(modes).toEqual(chains.map(() => ExecutionMode.SingleDefault))
  })

  it('credits each execution to its chain’s root wallet: the owner withdraws then stakes, a carried voice is one deposit', () => {
    const { executions } = decodeVote(buildVotesCall(plan).data)
    const calls = executions.map((e) => ({ value: e.value, ...decodeFunctionData({ abi: multivaultV2Abi, data: e.callData }) }))
    expect(calls.map((c) => [c.functionName, c.args?.[0]])).toEqual([
      ['redeemBatch', C],
      ['depositBatch', C],
      ['depositBatch', A],
      ['depositBatch', D],
    ])
    expect(calls.map((c) => c.value)).toEqual([0n, parseEther('3'), parseEther('0.2'), parseEther('0.5')])
    expect(calls[3].args).toEqual([D, [T2, T1], [1n, 1n], [parseEther('0.1'), parseEther('0.4')], [3n, 4n]])
  })

  it('hands QuestVoteEnforcer on every link the quest and entries, and the schedule witnesses on delegated chains (ADR 0008)', () => {
    const { chains } = decodeVote(buildVotesCall(plan).data)
    const expected = [ownArgs([T1]), ownArgs([T2]), delegatedArgs([T3]), delegatedArgs([T2, T1])]
    chains.forEach((chain, i) => {
      for (const link of chain) {
        for (const caveat of link.caveats) {
          const isEnforcer = caveat.enforcer.toLowerCase() === CONFIG.enforcer.toLowerCase()
          expect(caveat.args).toBe(isEnforcer ? expected[i] : '0x')
        }
      }
    })
  })

  it('leaves the signed delegations untouched: args are not part of the hash', () => {
    const { chains } = decodeVote(buildVotesCall(plan).data)
    expect(getDelegationHashOffchain(chains[3][0])).toBe(bToC.hash)
    expect(getDelegationHashOffchain(chains[3][1])).toBe(dToB.hash)
    expect(dToB.caveats[0].args).toBe('0x')
  })

  it('still votes with a step 1 self-delegation, which takes no args (ADR 0013)', () => {
    const legacy = signed(buildSelfDelegation({ chainId: 13579, votingAccount: VA_C, wallet: C, multivault: MULTIVAULT }), '05')
    const { chains } = decodeVote(buildVotesCall({ ...plan, quest: undefined, voices: [{ ...plan.voices[0], chain: [legacy] }] }).data)
    expect(chains.flat().flatMap((link) => link.caveats.map((c) => c.args))).toEqual(['0x', '0x', '0x', '0x'])
  })

  it('skips a voice with nothing to move and refuses a plan with nothing at all', () => {
    const { chains } = decodeVote(buildVotesCall({ ...plan, voices: [plan.voices[1], { ...plan.voices[2], deposits: [] }] }).data)
    expect(chains).toHaveLength(1)
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[1], deposits: [] }] })).toThrow(/Nothing to vote/)
  })

  it('refuses a withdrawal on a carried voice: a delegate deposits only (ADR 0004)', () => {
    const voices = [{ ...plan.voices[1], redeems: [{ termId: T3, shares: 1n, minAssets: 0n }] }]
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/deposits only/)
  })

  it('refuses a carried vote above the lowest cap of its chain, and lets the owner stake more', () => {
    const at = (assets: bigint) => [{ ...plan.voices[2], deposits: [{ termId: T3, assets, minShares: 0n }] }]
    expect(() => buildVotesCall({ ...plan, voices: at(parseEther('0.5')) })).not.toThrow()
    expect(() => buildVotesCall({ ...plan, voices: at(parseEther('0.5') + 1n) })).toThrow(/cap/)
    expect(() => buildVotesCall({ ...plan, voices: [plan.voices[0]] })).not.toThrow()
  })

  it('refuses two chains sharing a delegation: its use flag would refuse the second (ADR 0004)', () => {
    expect(() => buildVotesCall({ ...plan, voices: [plan.voices[1], plan.voices[1]] })).toThrow(/once/)
  })

  it('refuses more than MAX_TERMS_PER_CALL term ids in one execution', () => {
    const many = Array.from({ length: 33 }, (_, i) => ({ termId: T3, assets: BigInt(i + 1), minShares: 0n }))
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[0], redeems: [], deposits: many }] })).toThrow(/32/)
  })

  it('refuses a QuestVoteEnforcer chain without the quest, and a carried one without the schedule witnesses', () => {
    expect(() => buildVotesCall({ ...plan, quest: undefined })).toThrow(/quest/)
    expect(() => buildVotesCall({ ...plan, quest: { ...quest, startsOn: undefined } })).toThrow(/schedule/)
  })

  it('refuses a term id whose entry is unknown', () => {
    const T4: Hex = `0x${'d4'.repeat(32)}`
    const voices = [{ ...plan.voices[1], deposits: [{ termId: T4, assets: 1n, minShares: 1n }] }]
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/entry/)
  })

  it('refuses a voice credited to a wallet its terms do not name: the enforcer would revert', () => {
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[1], wallet: D }] })).toThrow(/wallet/)
  })

  it('refuses a caveat it cannot give args to', () => {
    const odd = { ...aToC, caveats: [...aToC.caveats, { enforcer: B, terms: '0x' as Hex, args: '0x' as Hex }] }
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[1], chain: [odd] }] })).toThrow(/args/)
  })

  it('refuses chains redeemed by different wallets: one sender redeems them all', () => {
    const voices = [plan.voices[1], { ...plan.voices[2], chain: [dToB] }]
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/redeem/)
  })
})
