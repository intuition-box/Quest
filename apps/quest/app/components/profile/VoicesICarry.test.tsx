import { render, screen, within } from '@testing-library/react'
import type { Address, Hex } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { VoicesICarry } from './VoicesICarry'

vi.mock('@components/quest/AccountPicker', () => ({ addressGradient: () => '', shortAddress: (a: string) => a }))
vi.mock('@lib/hooks/useAuth', () => ({ useAuth: () => ({ authenticated: true, login: () => {} }) }))

const ME: Address = '0x0000000000000000000000000000000000000e0e'
const A6: Address = '0x0000000000000000000000000000000000000006'
const A7: Address = '0x0000000000000000000000000000000000000007'
const COLLECTION: Hex = `0x${'c0'.repeat(32)}`

const voice = (n: string, chain: Address[]) => ({
  hash: `0x${n.repeat(64)}`,
  owner: chain[0],
  chain,
  from: chain[chain.length - 2],
  relay: chain.length > 2,
  domainId: COLLECTION,
  cap: 5n * 10n ** 17n,
  budget: 2n * 10n ** 18n,
  leaf: {},
})

const renderWith = (voices: ReturnType<typeof voice>[]) =>
  render(
    <VoicesICarry
      hook={{ data: { kind: 'found', voices }, error: null } as unknown as Parameters<typeof VoicesICarry>[0]['hook']} // the fields the list reads
      domainLabel={() => 'Every quest'}
      passOnPlan={() => null}
      passOn={vi.fn()}
      publisher
    />,
  )

describe('VoicesICarry: a relayed voice sits under the wallet it comes through (PR #35 review)', () => {
  it('lists account 6’s voice inside account 7’s, not beside it', () => {
    renderWith([voice('2', [A6, A7, ME]), voice('1', [A7, ME])])
    const top = screen.getByRole('list', { name: 'Voices you carry' })
    const direct = within(top).getAllByRole('listitem').filter((li) => li.parentElement === top)
    expect(direct).toHaveLength(1)
    expect(within(direct[0]).getByText(A7)).toBeTruthy()
    const relayed = within(direct[0]).getByRole('list', { name: `Voices relayed by ${A7}` })
    expect(within(relayed).getByText(A6)).toBeTruthy()
  })

  it('shows a carrier with no voice of its own as relaying only', () => {
    renderWith([voice('2', [A6, A7, ME])])
    expect(screen.getByText('Relays these voices; no voice of its own to you.')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: `Voices relayed by ${A7}` })).getByText(A6)).toBeTruthy()
  })
})
