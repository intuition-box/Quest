import { renderHook, waitFor } from '@testing-library/react'
import type { Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deriveVotingAccount } from '@lib/delegation/voting-account'

import { CHAIN, DELEGATE, net, OWNER, resetNet, wrapper } from '../../../tests/delegation-harness'
import { useCastBy } from './useCastBy'

vi.mock('wagmi', async () => (await import('../../../tests/delegation-harness')).wagmiMock)
vi.mock('@lib/delegation/rpc-client', async () => (await import('../../../tests/delegation-harness')).rpcClientMock)
vi.mock('wagmi/actions', async () => (await import('../../../tests/delegation-harness')).wagmiActionsMock)
vi.mock('@lib/intuition/multivault', async () => (await import('../../../tests/delegation-harness')).multivaultMock)
vi.mock('@lib/intuition/graphql', async () => (await import('../../../tests/delegation-harness')).graphqlMock)

const TX: Hex = `0x${'AB'.repeat(32)}`

beforeEach(() => resetNet(OWNER.address))

describe('useCastBy: "cast by <delegate>" in the history (spec/plan/profile.md "Decided" 7)', () => {
  it('names the delegate of each redemption rooted at the wallet’s voting account', async () => {
    const va = (await deriveVotingAccount(CHAIN, OWNER.address)).address
    net.redeemedLogs = [{ transactionHash: TX, args: { rootDelegator: va, redeemer: DELEGATE.address } }]
    const { result } = renderHook(() => useCastBy(OWNER.address), { wrapper: wrapper() })
    await waitFor(() => expect(result.current).toEqual({ [TX.toLowerCase()]: DELEGATE.address }))
  })

  it('is empty without a wallet', () => {
    const { result } = renderHook(() => useCastBy(undefined), { wrapper: wrapper() })
    expect(result.current).toEqual({})
  })
})
