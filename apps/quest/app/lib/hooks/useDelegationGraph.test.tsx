import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { loadQuestVoteEnforcer } from '@lib/delegation/deployments'
import { INTUITION } from '@lib/intuition/network'

import { wrapper } from '../../../tests/delegation-harness'
import {
  CHAIN,
  DELEGATE,
  OWNER,
  publishDelegation,
  publishWalletDelegation,
  resetNet,
} from '../../../tests/fake-network'
import { useDelegationGraph } from './useDelegationGraph'

vi.mock('wagmi', async () => (await import('../../../tests/delegation-harness')).wagmiMock)
vi.mock('@lib/delegation/rpc-client', async () => (await import('../../../tests/delegation-harness')).rpcClientMock)
vi.mock('wagmi/actions', async () => (await import('../../../tests/delegation-harness')).wagmiActionsMock)
vi.mock('@lib/intuition/multivault', async () => (await import('../../../tests/delegation-harness')).multivaultMock)
vi.mock('@lib/intuition/graphql', async () => (await import('../../../tests/delegation-harness')).graphqlMock)
vi.mock('@lib/delegation/manager-key-store', async (actual) => (await import('../../../tests/delegation-harness')).keyStoreMock(actual))

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault)
if (deployment.kind !== 'deployed') throw new Error('the testnet manifest ships with the app')
const config = deployment.config

beforeEach(() => resetNet(undefined))

describe('useDelegationGraph: the Delegations page reads the manager model (ADR 0047)', () => {
  it('draws a delegation signed through the delegation managers, wallet to wallet', async () => {
    await publishDelegation(config, OWNER, DELEGATE.address)
    const { result } = renderHook(() => useDelegationGraph(), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).not.toBe('pending'))
    if (result.current.error) throw result.current.error
    const data = result.current.data
    expect(data?.kind).toBe('found')
    expect(data?.kind === 'found' && data.links.map((l) => [l.from, l.to])).toEqual([[OWNER.address, DELEGATE.address]])
  })

  it('no longer draws a wallet-model delegation', async () => {
    await publishWalletDelegation(config, OWNER, DELEGATE.address)
    const { result } = renderHook(() => useDelegationGraph(), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.data).toBeDefined())
    const data = result.current.data
    expect(data?.kind === 'found' ? data.links : []).toEqual([])
  })
})
