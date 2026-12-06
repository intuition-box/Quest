import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useActivityFeed } from './useActivityFeed'

/** The indexer's subscriptions: the variables each one was opened with. */
const opened = vi.hoisted(() => [] as Array<{ where: Record<string, unknown>; limit: number }>)
vi.mock('@lib/intuition/graphql', () => ({
  gqlRequest: async () => ({ signals: [], triples: [] }),
  gqlSubscribe: (_query: string, variables: { where: Record<string, unknown>; limit: number }) => {
    opened.push(variables)
    return () => {}
  },
}))

const WALLET = '0x0478c3b20204ab3ab93241dff3a04fa178ae0f74'

describe('useActivityFeed: the account filter of the profile’s history (spec/plan/profile.md "Decided" 7)', () => {
  it('keeps the wallet’s votes and submissions, by its checksummed address', () => {
    opened.length = 0
    renderHook(() => useActivityFeed({ account: WALLET }))
    const [signals, triples] = opened
    expect(signals.where).toMatchObject({ account_id: { _eq: '0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74' } })
    expect(triples.where).toMatchObject({ creator_id: { _eq: '0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74' } })
  })

  it('reads everyone without an account, as before', () => {
    opened.length = 0
    renderHook(() => useActivityFeed({}))
    const [signals, triples] = opened
    expect(signals.where).not.toHaveProperty('account_id')
    expect(triples.where).not.toHaveProperty('creator_id')
  })
})
