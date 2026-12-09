import { render, screen, within } from '@testing-library/react'
import type { Address } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import Members from './members'

const M1: Address = '0xa0a0000000000000000000000000000000000001'
const M2: Address = '0xb0b0000000000000000000000000000000000002'
const NOBODY = { accounts: [], members: [] }

vi.mock('@remix-run/react', () => ({ useLoaderData: () => ({ userAddress: undefined }) }))
vi.mock('@server/auth', () => ({ getUser: vi.fn() }))
vi.mock('@lib/hooks/useAuth', () => ({ useAuth: () => ({ authenticated: false, login: () => {} }) }))
vi.mock('@lib/hooks/useAccountNames', () => ({ useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }) }))
vi.mock('@lib/quest/standings', () => ({ useQuestMembers: () => ({ members: [M1, M2], isLoading: false, error: null }) }))
vi.mock('@lib/quest/members', () => ({ useMembershipClaims: () => ({ data: { triples: [] }, isLoading: false, error: null }), useNominate: () => vi.fn() }))
vi.mock('@lib/intuition/multivault', () => ({ useProtocolConfig: () => ({ data: undefined }) }))
vi.mock('@lib/intuition/indexer', () => ({ refreshAfterTx: vi.fn() }))
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }))
// the nominee list and the picker reach the indexer and the UI kit's barrel; neither is under test here
vi.mock('@components/vote/StakeDistribution', () => ({ StakeDistribution: () => null }))
vi.mock('@components/quest/AccountPicker', async (original) => ({
  ...(await original<typeof import('@components/quest/AccountPicker')>()),
  AccountPicker: ({ id }: { id: string }) => <input id={id} />,
}))
vi.mock('@lib/hooks/usePeople', () => ({
  usePeople: () => ({
    memberCount: 2,
    of: (account: Address) => ({
      account,
      name: account === M1 ? 'one.box' : 'two.box',
      member: true,
      quests: account === M1 ? 4 : 0,
      reputation: {
        carried: { voices: 0, members: 0 },
        atlas: { trust: { accounts: [M2], members: [M2] }, collaborates: NOBODY, follow: NOBODY, interacted: NOBODY, skills: [], tools: [] },
        names: {},
      },
    }),
  }),
}))

describe('Members: each approved member is the onboarding’s delegate card (ADR 0084)', () => {
  it('shows one card per member, with its name, its status and its Atlas stats', () => {
    render(<Members />)
    const list = screen.getByRole('list', { name: 'Approved members' })
    const cards = within(list).getAllByRole('listitem').filter((li) => li.parentElement === list)
    expect(cards).toHaveLength(2)
    expect(within(cards[0]).getByText('one.box')).toBeTruthy()
    expect(within(cards[0]).getByText('Approved')).toBeTruthy()
    expect(within(cards[0]).getByText('trusted by')).toBeTruthy()
    expect(within(cards[0]).getByText(/Voted on 4 quests/)).toBeTruthy()
    expect(within(cards[1]).getByText('two.box')).toBeTruthy()
  })

  it('keeps the nomination form', () => {
    render(<Members />)
    expect(screen.getByRole('heading', { name: 'Nominate someone' })).toBeTruthy()
  })
})
