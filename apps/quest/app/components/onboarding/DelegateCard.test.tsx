import { render, screen, within } from '@testing-library/react'
import type { Address } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import type { AtlasSignals } from '@lib/delegation/atlas-signals'

import { DelegateCard } from './DelegateCard'

vi.mock('@lib/hooks/useAccountNames', () => ({ useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }) }))

const A: Address = '0xa0a0000000000000000000000000000000000001'
const B: Address = '0xb0b0000000000000000000000000000000000002'
const C: Address = '0xc0c0000000000000000000000000000000000003'
const NOBODY = { accounts: [], members: [] }
const ATLAS: AtlasSignals = {
  trust: { accounts: [B, C], members: [B] },
  collaborates: NOBODY,
  follow: { accounts: [C], members: [] },
  interacted: NOBODY,
  skills: [{ label: 'Governance', for: { accounts: [B], members: [B] }, against: NOBODY, claimed: false }],
  tools: [],
}
const reputation = { carried: { voices: 2, members: 1 }, atlas: ATLAS, names: {} }

describe('DelegateCard outside the onboarding (ADR 0084)', () => {
  it('shows the person and its Atlas stats with nothing to choose', () => {
    render(
      <ul>
        <DelegateCard account={A} name="alice.box" member quests={3} reputation={reputation} memberCount={4} />
      </ul>,
    )
    // the person is not a toggle: only "Expand" is a button
    expect(screen.getByText('alice.box').closest('button')).toBeNull()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Expand'])
    expect(screen.getByText('Member')).toBeTruthy()
    const trusted = screen.getByText('trusted by').parentElement as HTMLElement // the count and its label share one block
    expect(within(trusted).getByText('2')).toBeTruthy()
    expect(screen.getByText('Governance')).toBeTruthy()
    expect(screen.getByText(/Voted on 3 quests · carries 2 voices, 1 from members/)).toBeTruthy()
  })

  it('names its badge, links the address and holds the content it is given', () => {
    render(
      <ul>
        <DelegateCard account={A} name="alice.box" member badge="Approved" href="https://explorer/address/A" quests={0} reputation={reputation} memberCount={4}>
          <p>Extra content</p>
        </DelegateCard>
      </ul>,
    )
    expect(screen.getByText('Approved')).toBeTruthy()
    expect(screen.queryByText('Member')).toBeNull()
    expect(screen.getByRole('link', { name: /0xa0a0/ }).getAttribute('href')).toBe('https://explorer/address/A')
    expect(within(screen.getByRole('listitem')).getByText('Extra content')).toBeTruthy()
  })

  it('writes an address in mono, the explorer link’s words in the sans font', () => {
    render(
      <ul>
        <DelegateCard account={A} name="0xa0a0…0001" member={false} href="https://explorer/address/A" quests={0} reputation={reputation} memberCount={4} />
      </ul>,
    )
    expect(screen.getByText('0xa0a0…0001').className).toContain('font-mono')
    expect(screen.getByRole('link', { name: 'View on explorer ↗' }).className).not.toContain('font-mono')
  })

  it('keeps a named person’s address link in mono', () => {
    render(
      <ul>
        <DelegateCard account={A} name="alice.box" member={false} href="https://explorer/address/A" quests={0} reputation={reputation} memberCount={4} />
      </ul>,
    )
    expect(screen.getByText('alice.box').className).not.toContain('font-mono')
    expect(screen.getByRole('link', { name: '0xa0a0…0001' }).className).toContain('font-mono')
  })

  it('stays a choice in the onboarding: a pressed toggle and the share', () => {
    render(
      <ul>
        <DelegateCard account={A} name="alice.box" member={false} quests={0} reputation={reputation} memberCount={4} chosen share="20 %" onToggle={() => {}} />
      </ul>,
    )
    expect(screen.getByRole('button', { pressed: true })).toBeTruthy()
    expect(screen.getByText('20 %')).toBeTruthy()
  })

  it('leaves the onboarding’s unnamed candidate as it was', () => {
    render(
      <ul>
        <DelegateCard account={A} name="0xa0a0…0001" member={false} quests={0} reputation={reputation} memberCount={4} onToggle={() => {}} />
      </ul>,
    )
    expect(screen.getByText('0xa0a0…0001').className).not.toContain('font-mono')
  })
})
