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
import type { SignedDelegation } from './signing'
import { buildVotesCall, percentOf, preflightCall } from './vote'

const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const WALLET: Address = '0x1111111111111111111111111111111111111111'
const T1: Hex = `0x${'a1'.repeat(32)}`
const T2: Hex = `0x${'b2'.repeat(32)}`
const T3: Hex = `0x${'c3'.repeat(32)}`

const managerAbi = parseAbi([
  'function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)',
])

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

describe('buildVotesCall: one chain per voice the delegate carries (ADRs 0005, 0012, 0013)', () => {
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
  // A's voice delegated to C (cap 1), D's voice relayed by B to C (cap 0.5)
  const aToC = signed(
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: VA_A,
      ownerWallet: A,
      delegateWallet: C,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther('1'),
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
    }),
    '03',
  )
  const bToC = signed(
    buildRelay({ config: CONFIG, parent: dToB, carrierWallet: B, nextWallet: C, domainId: QUEST, capPerQuest: parseEther('0.5') }),
    '04',
  )

  const plan = {
    multivault: MULTIVAULT,
    curveId: 1n,
    quest,
    voices: [
      { chain: [aToC], wallet: A, deposits: [{ termId: T3, assets: parseEther('0.2'), minShares: 2n }] },
      {
        chain: [bToC, dToB],
        wallet: D,
        deposits: [
          { termId: T2, assets: parseEther('0.1'), minShares: 3n },
          { termId: T1, assets: parseEther('0.4'), minShares: 4n },
        ],
      },
    ],
  }

  const delegatedArgs = (termIds: Hex[]) =>
    encodeQuestVoteArgs({ questId: QUEST, entryIds: termIds.map((t) => ENTRY[t]), startsOn, endsOn })

  it('sends every voice in one redeemDelegations, each chain leaf to root', () => {
    const call = buildVotesCall(plan)
    expect(call.to).toBe(FRAMEWORK.delegationManager)
    expect(call.value).toBe(0n)
    const { chains, modes } = decodeVote(call.data)
    expect(chains.map((chain) => chain.map((link) => link.signature))).toEqual([
      [aToC.signature],
      [bToC.signature, dToB.signature],
    ])
    expect(modes).toEqual(chains.map(() => ExecutionMode.SingleDefault))
  })

  it('credits each execution to its chain’s root wallet, one deposit per carried voice', () => {
    const { executions } = decodeVote(buildVotesCall(plan).data)
    const calls = executions.map((e) => ({ value: e.value, ...decodeFunctionData({ abi: multivaultV2Abi, data: e.callData }) }))
    expect(calls.map((c) => [c.functionName, c.args?.[0]])).toEqual([
      ['depositBatch', A],
      ['depositBatch', D],
    ])
    expect(calls.map((c) => c.value)).toEqual([parseEther('0.2'), parseEther('0.5')])
    expect(calls[1].args).toEqual([D, [T2, T1], [1n, 1n], [parseEther('0.1'), parseEther('0.4')], [3n, 4n]])
  })

  it('hands QuestVoteEnforcer on every link the quest, the entries and the schedule witnesses (ADR 0008)', () => {
    const { chains } = decodeVote(buildVotesCall(plan).data)
    const expected = [delegatedArgs([T3]), delegatedArgs([T2, T1])]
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
    expect(getDelegationHashOffchain(chains[1][0])).toBe(bToC.hash)
    expect(getDelegationHashOffchain(chains[1][1])).toBe(dToB.hash)
    expect(dToB.caveats[0].args).toBe('0x')
  })

  it('skips a voice with nothing to move and refuses a plan with nothing at all', () => {
    const { chains } = decodeVote(buildVotesCall({ ...plan, voices: [plan.voices[0], { ...plan.voices[1], deposits: [] }] }).data)
    expect(chains).toHaveLength(1)
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[0], deposits: [] }] })).toThrow(/Nothing to vote/)
  })

  it('refuses the delegate’s own voice: a wallet votes its own directly (ADR 0012)', () => {
    const own = signed(
      buildDelegation({
        config: CONFIG,
        ownerVotingAccount: VA_C,
        ownerWallet: A,
        delegateWallet: C,
        domainId: CONFIG.collectionId,
        capPerQuest: parseEther('1'),
      }),
      '05',
    )
    expect(() => buildVotesCall({ ...plan, voices: [{ chain: [own], wallet: C, deposits: plan.voices[0].deposits }] })).toThrow(/directly/)
  })

  it('refuses a carried vote above the lowest cap of its chain', () => {
    const at = (assets: bigint) => [{ ...plan.voices[1], deposits: [{ termId: T3, assets, minShares: 0n }] }]
    expect(() => buildVotesCall({ ...plan, voices: at(parseEther('0.5')) })).not.toThrow()
    expect(() => buildVotesCall({ ...plan, voices: at(parseEther('0.5') + 1n) })).toThrow(/cap/)
  })

  it('refuses two chains sharing a delegation: its use flag would refuse the second (ADR 0004)', () => {
    expect(() => buildVotesCall({ ...plan, voices: [plan.voices[0], plan.voices[0]] })).toThrow(/once/)
  })

  it('refuses more than MAX_TERMS_PER_CALL term ids in one execution', () => {
    const many = Array.from({ length: 33 }, (_, i) => ({ termId: T3, assets: BigInt(i + 1), minShares: 0n }))
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[0], deposits: many }] })).toThrow(/32/)
  })

  it('refuses a term id whose entry is unknown', () => {
    const T4: Hex = `0x${'d4'.repeat(32)}`
    const voices = [{ ...plan.voices[0], deposits: [{ termId: T4, assets: 1n, minShares: 1n }] }]
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/entry/)
  })

  it('refuses a voice credited to a wallet its terms do not name: the enforcer would revert', () => {
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[0], wallet: D }] })).toThrow(/wallet/)
  })

  it('refuses a caveat it cannot give args to', () => {
    const odd = { ...aToC, caveats: [...aToC.caveats, { enforcer: B, terms: '0x' as Hex, args: '0x' as Hex }] }
    expect(() => buildVotesCall({ ...plan, voices: [{ ...plan.voices[0], chain: [odd] }] })).toThrow(/args/)
  })

  it('refuses chains redeemed by different wallets: one sender redeems them all', () => {
    const voices = [plan.voices[0], { ...plan.voices[1], chain: [dToB] }]
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/redeem/)
  })
})

describe('percentOf', () => {
  it('gives a part of a whole in percent, one decimal', () => {
    expect(percentOf(66_000000000000000n, 500_000000000000000n)).toBe('13.2 %')
    expect(percentOf(1n, 3n)).toBe('33.3 %')
    expect(percentOf(5n, 5n)).toBe('100 %')
  })

  it('is 0 % of an empty whole rather than a division by zero', () => {
    expect(percentOf(0n, 0n)).toBe('0 %')
  })
})
