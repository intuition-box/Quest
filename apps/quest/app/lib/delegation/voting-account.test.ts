// @vitest-environment node
import {
  decodeFunctionData,
  encodeAbiParameters,
  parseEther,
  type Address,
  type PublicClient,
} from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { multivaultV2Abi } from '../intuition/abi'
import { FRAMEWORK } from './framework'
import {
  APPROVAL_BOTH,
  LOW_BALANCE,
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  onboardingStep,
  questVoteGate,
  readVotingAccountState,
  votingAccountReadError,
  votingAccountStatus,
} from './voting-account'

const WALLET: Address = '0x1111111111111111111111111111111111111111'
const OTHER: Address = '0x2222222222222222222222222222222222222222'
const MULTIVAULT: Address = '0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91'
const CHAIN = 13579

describe('deriveVotingAccount', () => {
  it('gives each wallet one deterministic address', async () => {
    const a = await deriveVotingAccount(CHAIN, WALLET)
    const b = await deriveVotingAccount(CHAIN, WALLET)
    const c = await deriveVotingAccount(CHAIN, OTHER)
    expect(a.address).toBe(b.address)
    expect(a.address).not.toBe(c.address)
    expect(a.address).not.toBe(WALLET)
  })
})

describe('buildDeployCall', () => {
  it('deploys through the canonical SimpleFactory, sent by the wallet', async () => {
    const account = await deriveVotingAccount(CHAIN, WALLET)
    const call = buildDeployCall(account)
    expect(call.to).toBe(FRAMEWORK.simpleFactory)
    expect(call.data).toBe(account.factoryData)
    expect(call.value).toBe(0n)
  })
})

describe('buildFundCall', () => {
  it('sends TRUST from the wallet to the voting account', () => {
    const va = '0x3333333333333333333333333333333333333333'
    expect(buildFundCall(va, parseEther('1'))).toEqual({ to: va, value: parseEther('1') })
  })

  it('refuses a zero amount', () => {
    expect(() => buildFundCall(WALLET, 0n)).toThrow(/positive/)
  })
})

describe('buildApproveCall', () => {
  it('approves the voting account for BOTH deposits and redemptions', () => {
    const va = '0x3333333333333333333333333333333333333333'
    const call = buildApproveCall(MULTIVAULT, va)
    expect(call.to).toBe(MULTIVAULT)
    expect(call.value).toBe(0n)
    const decoded = decodeFunctionData({ abi: multivaultV2Abi, data: call.data })
    expect(decoded.functionName).toBe('approve')
    expect(decoded.args).toEqual([va, APPROVAL_BOTH])
    expect(APPROVAL_BOTH).toBe(3)
  })
})

/** A public client mocked at the network boundary: code, balance, logs. */
function mockClient({
  code,
  balance,
  approvals,
}: {
  code: `0x${string}` | undefined
  balance: bigint
  approvals: number[]
}) {
  const getLogs = vi.fn(async () =>
    approvals.map((approvalType, i) => ({
      blockNumber: BigInt(i + 1),
      logIndex: 0,
      data: encodeAbiParameters([{ type: 'uint8' }], [approvalType]),
      topics: [],
      args: { approvalType },
    })),
  )
  return {
    client: {
      getCode: vi.fn(async () => code),
      getBalance: vi.fn(async () => balance),
      getLogs,
    } as unknown as PublicClient, // the three methods the service calls
    getLogs,
  }
}

describe('onboardingStep', () => {
  const state = { deployed: true, balance: parseEther('1'), funded: true, lowBalance: false, approved: true }

  it('walks spec/plan/quest-delegation.md steps 1 to 4 in order', () => {
    expect(onboardingStep({ ...state, deployed: false, funded: false, approved: false }, false)).toBe('deploy')
    expect(onboardingStep({ ...state, funded: false, approved: false }, false)).toBe('fund')
    expect(onboardingStep({ ...state, approved: false }, false)).toBe('approve')
    expect(onboardingStep(state, false)).toBe('sign')
    expect(onboardingStep(state, true)).toBe('ready')
  })

  it('stays ready when votes bring the balance under 1 TRUST: that is a warning, not a step', () => {
    expect(onboardingStep({ ...state, balance: 1n, funded: false, lowBalance: true }, true)).toBe('ready')
  })

  it('asks for the approval again if the wallet withdrew it', () => {
    expect(onboardingStep({ ...state, approved: false }, true)).toBe('approve')
  })
})

describe('votingAccountStatus', () => {
  const read = { wallet: WALLET, hasClient: true, isLoading: false, error: null }

  it('has no wallet until the wallet connection reports one', () => {
    expect(votingAccountStatus({ ...read, wallet: undefined, step: undefined })).toEqual({ kind: 'no-wallet' })
  })

  it('cannot read without a client for the Intuition chain, and says so', () => {
    expect(votingAccountStatus({ ...read, hasClient: false, step: undefined })).toEqual({ kind: 'no-client' })
  })

  it('is loading only while a read is in flight', () => {
    expect(votingAccountStatus({ ...read, isLoading: true, step: undefined })).toEqual({ kind: 'loading' })
  })

  it('names the cause of a failed read', () => {
    expect(votingAccountStatus({ ...read, error: new Error('rpc down\nstack'), step: undefined })).toEqual({
      kind: 'failed',
      message: 'rpc down',
    })
  })

  it('treats an idle read with no result as failed, never as an unknown error', () => {
    const status = votingAccountStatus({ ...read, step: undefined })
    expect(status.kind).toBe('failed')
    expect(status).not.toMatchObject({ message: expect.stringMatching(/unknown/i) })
  })

  it('reports the onboarding step once read', () => {
    expect(votingAccountStatus({ ...read, step: 'fund' })).toEqual({ kind: 'read', step: 'fund' })
  })
})

describe('votingAccountReadError', () => {
  const chain = { name: 'Intuition Testnet', id: 13579 }

  it('names the cause and offers a retry after a failed read', () => {
    expect(votingAccountReadError({ kind: 'failed', message: 'rpc down' }, chain)).toBe(
      'Your voting account couldn’t be read: rpc down. Retry from the vote button.',
    )
  })

  it('does not double a period the cause already ends with', () => {
    expect(votingAccountReadError({ kind: 'failed', message: 'HTTP request failed.' }, chain)).toBe(
      'Your voting account couldn’t be read: HTTP request failed. Retry from the vote button.',
    )
  })

  it('names the missing chain connection and promises no retry', () => {
    expect(votingAccountReadError({ kind: 'no-client' }, chain)).toBe(
      'Your voting account couldn’t be read: no connection to Intuition Testnet (chain 13579).',
    )
  })
})

describe('questVoteGate', () => {
  it('asks to connect a wallet when the voting account has none', () => {
    expect(questVoteGate({ kind: 'no-wallet' })).toEqual({ kind: 'connect' })
  })

  it('waits while the voting account is read', () => {
    expect(questVoteGate({ kind: 'loading' })).toEqual({ kind: 'loading' })
  })

  it.each(['deploy', 'fund', 'approve', 'sign'] as const)(
    'refuses to vote and sends to the setup while the next step is %s (ADR 0003)',
    (step) => {
      expect(questVoteGate({ kind: 'read', step })).toEqual({ kind: 'setup', step })
    },
  )

  it('refuses to vote when the voting account could not be read', () => {
    expect(questVoteGate({ kind: 'failed', message: 'rpc down' })).toEqual({ kind: 'unavailable', canRetry: true })
  })

  it('offers no retry when there is no client to read with: a refetch could not run', () => {
    expect(questVoteGate({ kind: 'no-client' })).toEqual({ kind: 'unavailable', canRetry: false })
  })

  it('neither waits nor votes when the app login reports a wallet the wallet connection does not', () => {
    // useAuth says connected; wagmi has no account yet, or no client: the query is disabled
    for (const status of [
      votingAccountStatus({ wallet: undefined, hasClient: true, isLoading: false, error: null, step: undefined }),
      votingAccountStatus({ wallet: WALLET, hasClient: false, isLoading: false, error: null, step: undefined }),
    ]) {
      expect(['loading', 'vote']).not.toContain(questVoteGate(status).kind)
    }
  })

  it('votes only through a ready voting account', () => {
    expect(questVoteGate({ kind: 'read', step: 'ready' })).toEqual({ kind: 'vote' })
  })
})

describe('readVotingAccountState', () => {
  const va = '0x3333333333333333333333333333333333333333' as const

  it('reports a fresh wallet: nothing deployed, funded or approved', async () => {
    const { client } = mockClient({ code: undefined, balance: 0n, approvals: [] })
    const state = await readVotingAccountState(client, { wallet: WALLET, votingAccount: va, multivault: MULTIVAULT })
    expect(state).toEqual({
      deployed: false,
      balance: 0n,
      funded: false,
      lowBalance: true,
      approved: false,
    })
  })

  it('reports a ready account: deployed, at least 1 TRUST, approved BOTH', async () => {
    const { client, getLogs } = mockClient({ code: '0x60806040', balance: parseEther('1'), approvals: [3] })
    const state = await readVotingAccountState(client, { wallet: WALLET, votingAccount: va, multivault: MULTIVAULT })
    expect(state).toMatchObject({ deployed: true, funded: true, lowBalance: false, approved: true })
    // the approval is read for this (sender = voting account, receiver = wallet) pair
    expect(getLogs).toHaveBeenCalledWith(
      expect.objectContaining({ address: MULTIVAULT, args: { sender: va, receiver: WALLET } }),
    )
  })

  it('warns when the balance drops below 1 TRUST', async () => {
    const { client } = mockClient({ code: '0x60', balance: LOW_BALANCE - 1n, approvals: [3] })
    const state = await readVotingAccountState(client, { wallet: WALLET, votingAccount: va, multivault: MULTIVAULT })
    expect(state.lowBalance).toBe(true)
    expect(LOW_BALANCE).toBe(parseEther('1'))
  })

  it('treats the latest approval as the one in force', async () => {
    const { client } = mockClient({ code: '0x60', balance: parseEther('2'), approvals: [3, 0] })
    const state = await readVotingAccountState(client, { wallet: WALLET, votingAccount: va, multivault: MULTIVAULT })
    expect(state.approved).toBe(false)
  })

  it('does not count a DEPOSIT-only approval', async () => {
    const { client } = mockClient({ code: '0x60', balance: parseEther('2'), approvals: [1] })
    const state = await readVotingAccountState(client, { wallet: WALLET, votingAccount: va, multivault: MULTIVAULT })
    expect(state.approved).toBe(false)
  })
})
