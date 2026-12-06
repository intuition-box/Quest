import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DELEGATE, net, OTHER, OWNER, resetNet, wrapper } from '../../../tests/delegation-harness'
import { useDelegateSignals } from './useDelegateSignals'

vi.mock('wagmi', async () => (await import('../../../tests/delegation-harness')).wagmiMock)
vi.mock('@lib/delegation/rpc-client', async () => (await import('../../../tests/delegation-harness')).rpcClientMock)
vi.mock('wagmi/actions', async () => (await import('../../../tests/delegation-harness')).wagmiActionsMock)
vi.mock('@lib/intuition/multivault', async () => (await import('../../../tests/delegation-harness')).multivaultMock)
vi.mock('@lib/intuition/graphql', async () => (await import('../../../tests/delegation-harness')).graphqlMock)

const wei = (n: number) => (BigInt(n) * 10n ** 18n).toString()
const price = { vaults: [{ current_share_price: (10n ** 18n).toString() }] }
const quest = (id: string, endDate: string) => ({ id, title: `Quest ${id}`, status: 'past', endDate })

beforeEach(() => {
  resetNet(OWNER.address)
  net.signalTriples = [
    {
      term_id: 't1',
      object_id: 'q1',
      subject: { term_id: 'A', label: 'Entry A' },
      term: price,
      counter_term: price,
      positions: [{ account_id: DELEGATE.address, shares: wei(3) }],
      counter_positions: [],
    },
  ]
})

describe('useDelegateSignals: the signal in "My delegates" (ADR 0021)', () => {
  it('reads every delegate in one query over the ended quests', async () => {
    const quests = [quest('q1', '2026-11-01'), { id: 'q2', title: 'Open', status: 'ongoing', endDate: '2026-12-30' }]
    const { result } = renderHook(
      () => useDelegateSignals({ quests, delegates: [DELEGATE.address, OTHER.address], members: [], curveId: '1' }),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.signals[DELEGATE.address]?.voted).toBe(1))
    expect(net.signalQueries).toHaveLength(1)
    expect(net.signalQueries[0].questIds).toEqual(['q1'])
    expect(result.current.signals[OTHER.address]).toMatchObject({ voted: 0, top3: 0 })
    expect(result.current.signals[DELEGATE.address].votes[0].choice).toEqual({ entryId: 'A', label: 'Entry A' })
  })

  it('asks nothing while there is no delegate, and again only when the list changes', async () => {
    const quests = [quest('q1', '2026-11-01')]
    const { result, rerender } = renderHook(
      ({ delegates }) => useDelegateSignals({ quests, delegates, members: [], curveId: '1' }),
      { wrapper: wrapper(), initialProps: { delegates: [] as `0x${string}`[] } },
    )
    expect(net.signalQueries).toHaveLength(0)
    rerender({ delegates: [DELEGATE.address] })
    await waitFor(() => expect(result.current.signals[DELEGATE.address]).toBeDefined())
    rerender({ delegates: [DELEGATE.address] })
    expect(net.signalQueries).toHaveLength(1)
  })

  it('reports a failed read and shows no signal', async () => {
    net.signalTriples = [{}]
    const { result } = renderHook(
      () => useDelegateSignals({ quests: [quest('q1', '2026-11-01')], delegates: [DELEGATE.address], members: [], curveId: '1' }),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(result.current.error).toBeTruthy(), { timeout: 4000 })
    expect(result.current.signals).toEqual({})
  })
})
