import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useActivityFeed } from './useActivityFeed'

/** The indexer's subscriptions: the variables each one was opened with. */
const opened = vi.hoisted(() => [] as Array<{ where: Record<string, unknown>; limit: number }>)
/** What the indexer sends to each subscription, by the document's name. */
const rows = vi.hoisted(() => ({ signals: [] as unknown[], triples: [] as unknown[] }))
vi.mock('@lib/intuition/graphql', () => ({
  gqlRequest: async () => ({ signals: [], triples: [] }),
  gqlSubscribe: (
    query: string,
    variables: { where: Record<string, unknown>; limit: number },
    sink: { next: (d: unknown) => void },
  ) => {
    opened.push(variables)
    sink.next(query.includes('ActivitySignals') ? { signals: rows.signals } : { triples: rows.triples })
    return () => {}
  },
}))

const WALLET = '0x0478c3b20204ab3ab93241dff3a04fa178ae0f74'

describe('useActivityFeed: the account filter of the profile’s history (spec/plan/profile.md "Decided" 7)', () => {
  it('keeps the wallet’s votes, the deposits cast for it included (ADR 0020), and its submissions, by its checksummed address', () => {
    opened.length = 0
    renderHook(() => useActivityFeed({ account: WALLET }))
    const [signals, triples] = opened
    expect(signals.where).toMatchObject({
      _or: [
        { account_id: { _eq: '0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74' } },
        { deposit: { receiver_id: { _eq: '0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74' } } },
      ],
    })
    expect(triples.where).toMatchObject({ creator_id: { _eq: '0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74' } })
  })

  it('reads everyone without an account, as before', () => {
    opened.length = 0
    renderHook(() => useActivityFeed({}))
    const [signals, triples] = opened
    expect(signals.where).not.toHaveProperty('_or')
    expect(triples.where).not.toHaveProperty('creator_id')
  })
})

const VOTING_ACCOUNT = '0x2c2fD7d0292f0f51138621dF21C2B0ED02743197'
const OWNER = '0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88'
const TX = '0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189'

/** Indexer rows shaped like tx 0x0bc4…c5189 on 13579: a deposit the owner's voting account paid for the owner. */
const signal = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  created_at: '2026-12-06T10:00:00Z',
  transaction_hash: TX,
  delta: '1000',
  deposit_id: id,
  redemption_id: null,
  account: { id: VOTING_ACCOUNT, label: '0x2c2f...3197', image: null },
  deposit: { sender_id: VOTING_ACCOUNT, receiver_id: OWNER, receiver: { id: OWNER, label: 'alice', image: 'a.png' } },
  term: {
    type: 'Triple',
    triple: { term_id: 't', subject: { term_id: 's', label: 'Entry', image: null }, object: { term_id: 'q', label: 'Quest' } },
  },
  ...over,
})

describe('useActivityFeed: a delegated vote reads as the owner’s (ADR 0020)', () => {
  it('shows the owner wallet as the account and flags the vote delegated; an own vote is not flagged', async () => {
    rows.signals = [
      signal('d-1'),
      signal('o-1', {
        transaction_hash: '0x' + '11'.repeat(32),
        account: { id: OWNER, label: 'alice', image: 'a.png' },
        deposit: { sender_id: OWNER, receiver_id: OWNER, receiver: { id: OWNER, label: 'alice', image: 'a.png' } },
      }),
    ]
    const { result } = renderHook(() => useActivityFeed({}))
    await waitFor(() => expect(result.current.events).toHaveLength(2))
    const [delegated, own] = [...result.current.events].sort((a) => (a.id === 'd-1' ? -1 : 1))
    expect(delegated).toMatchObject({ kind: 'voted', account: { id: OWNER, label: 'alice' }, delegated: true, txHash: TX })
    expect(own).toMatchObject({ account: { id: OWNER }, delegated: false })
    rows.signals = []
  })
})
