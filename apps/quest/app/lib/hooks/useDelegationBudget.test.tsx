import { renderHook, waitFor } from '@testing-library/react'
import { parseEther } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { INTUITION } from '@lib/intuition/network'

import { wrapper } from '../../../tests/delegation-harness'
import {
  CHAIN,
  DELEGATE,
  net,
  onboard,
  OTHER,
  OWNER,
  publishDelegation,
  resetNet,
} from '../../../tests/fake-network'
import { useDelegationBudget } from './useDelegationBudget'

vi.mock('wagmi', async () => (await import('../../../tests/delegation-harness')).wagmiMock)
vi.mock('@lib/delegation/rpc-client', async () => (await import('../../../tests/delegation-harness')).rpcClientMock)
vi.mock('wagmi/actions', async () => (await import('../../../tests/delegation-harness')).wagmiActionsMock)
vi.mock('@lib/intuition/multivault', async () => (await import('../../../tests/delegation-harness')).multivaultMock)
vi.mock('@lib/intuition/graphql', async () => (await import('../../../tests/delegation-harness')).graphqlMock)
vi.mock('@lib/delegation/manager-key-store', async (actual) => (await import('../../../tests/delegation-harness')).keyStoreMock(actual))

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault)
if (deployment.kind !== 'deployed') throw new Error('the testnet manifest ships with the app')
const config = deployment.config

beforeEach(async () => {
  resetNet(OWNER.address)
  await publishDelegation(config, OWNER, DELEGATE.address, { cap: parseEther('6') })
  await publishDelegation(config, OWNER, OTHER.address, { cap: parseEther('4') })
})

const budgetWith = async (balance: bigint) => {
  // OWNER is onboarded by its first delegation: the budget sits on its voting account
  net.balances[(await onboard(config, OWNER)).votingAccount] = balance
  const { result } = renderHook(() => useDelegationBudget(), { wrapper: wrapper() })
  await waitFor(() => expect(result.current).not.toBeNull())
  return result.current
}

describe('useDelegationBudget: casts covered and the low-balance alert (spec/plan/voting-account.md "Decided" 4)', () => {
  it('counts the casts the balance pays at the total per quest', async () => {
    expect(await budgetWith(parseEther('35'))).toEqual({
      balance: parseEther('35'),
      totalPerQuest: parseEther('10'),
      casts: 3n,
      low: false,
    })
  })

  it('alerts under three casts', async () => {
    expect(await budgetWith(parseEther('29'))).toMatchObject({ casts: 2n, low: true })
  })
})
