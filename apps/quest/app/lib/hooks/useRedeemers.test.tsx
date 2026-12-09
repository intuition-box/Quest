import { renderHook, waitFor } from '@testing-library/react'
import type { Hex } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { wrapper } from '../../../tests/delegation-harness'
import { DELEGATE, net, OWNER, resetNet } from '../../../tests/fake-network'
import { useRedeemers } from './useRedeemers'

vi.mock('wagmi', async () => (await import('../../../tests/delegation-harness')).wagmiMock)
vi.mock('@lib/delegation/rpc-client', async () => (await import('../../../tests/delegation-harness')).rpcClientMock)
vi.mock('wagmi/actions', async () => (await import('../../../tests/delegation-harness')).wagmiActionsMock)
vi.mock('@lib/intuition/multivault', async () => (await import('../../../tests/delegation-harness')).multivaultMock)
vi.mock('@lib/intuition/graphql', async () => (await import('../../../tests/delegation-harness')).graphqlMock)

const TX: Hex = `0x${'ab'.repeat(32)}`
const TX2: Hex = `0x${'cd'.repeat(32)}`

beforeEach(() => resetNet(OWNER.address))

describe('useRedeemers: "cast by <delegate>" in the feed (ADR 0020)', () => {
  it('names the sender of each delegated transaction, and keeps the feed working for one it cannot read', async () => {
    net.txSenders[TX] = DELEGATE.address
    const { result } = renderHook(() => useRedeemers([TX, TX2]), { wrapper: wrapper() })
    await waitFor(() => expect(net.txReads.sort()).toEqual([TX, TX2]))
    await waitFor(() => expect(result.current).toEqual({ [TX]: DELEGATE.address }))
  })

  it('reads a hash once: a poll that brings the same hashes adds no read', async () => {
    net.txSenders[TX] = DELEGATE.address
    const { result, rerender } = renderHook(({ hashes }) => useRedeemers(hashes), { wrapper: wrapper(), initialProps: { hashes: [TX] } })
    await waitFor(() => expect(result.current).toEqual({ [TX]: DELEGATE.address }))
    rerender({ hashes: [TX] })
    expect(net.txReads).toEqual([TX])
  })

  it('reads nothing without a delegated vote', () => {
    renderHook(() => useRedeemers([]), { wrapper: wrapper() })
    expect(net.txReads).toEqual([])
  })
})
