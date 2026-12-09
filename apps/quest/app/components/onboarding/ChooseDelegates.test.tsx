import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import type { Address } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import { ChooseDelegates } from './ChooseDelegates'

const account = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address
const CANDIDATES = Array.from({ length: 12 }, (_, i) => ({ account: account(i + 1), label: `p${i + 1}.box`, quests: 12 - i, member: i < 3 }))

vi.mock('@lib/hooks/useDelegateCandidates', () => ({
  useDelegateCandidates: () => ({ candidates: CANDIDATES, memberCount: 3, isLoading: false, error: null }),
}))
vi.mock('@lib/hooks/useDelegateReputation', () => ({
  useDelegateReputation: () => ({ of: () => ({ carried: undefined, atlas: undefined, names: {} }), isLoading: false }),
}))
vi.mock('@lib/hooks/useAccountNames', () => ({ useAccountNames: () => ({ nameOf: (a: string) => a, hasName: () => false }) }))
vi.mock('@components/quest/AccountPicker', async (original) => ({
  ...(await original<typeof import('@components/quest/AccountPicker')>()),
  AccountPicker: ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) => (
    <input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}))

function Harness({ onContinue = () => {}, wallet }: { onContinue?: () => void; wallet?: Address }) {
  const [chosen, setChosen] = useState<Address[]>([])
  return <ChooseDelegates chosen={chosen} onChange={setChosen} wallet={wallet} onContinue={onContinue} onBack={() => {}} />
}

const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}\\b`) })

describe('ChooseDelegates', () => {
  it('lists the candidates, members marked, and cannot continue with nobody', () => {
    render(<Harness />)
    expect(screen.getAllByText('Member')).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Choose at least one' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Pick 5 to 10 people')
  })

  it('counts the chosen against the recommended 5 to 10 and shows the equal share', () => {
    render(<Harness />)
    for (const n of [1, 2, 3]) fireEvent.click(card(`p${n}.box`))
    expect(screen.getByRole('status')).toHaveTextContent('3 chosen. 2 more to reach the recommended 5')
    for (const n of [4, 5]) fireEvent.click(card(`p${n}.box`))
    expect(screen.getByRole('status')).toHaveTextContent('5 chosen. Each starts with 20 % of your voice')
    expect(card('p1.box')).toHaveAttribute('aria-pressed', 'true')
    for (const n of [6, 7, 8, 9, 10, 11]) fireEvent.click(card(`p${n}.box`))
    expect(screen.getByRole('status')).toHaveTextContent('11 chosen. More than 10')
  })

  it('takes a delegate out when clicked again, and continues with the set', () => {
    const onContinue = vi.fn()
    render(<Harness onContinue={onContinue} />)
    fireEvent.click(card('p1.box'))
    fireEvent.click(card('p2.box'))
    fireEvent.click(card('p1.box'))
    fireEvent.click(screen.getByRole('button', { name: 'Continue with 1 delegate' }))
    expect(onContinue).toHaveBeenCalledOnce()
  })

  it('adds an account found by the search, and refuses the wallet itself', () => {
    render(<Harness wallet={account(99)} />)
    const search = screen.getByLabelText(/Someone not listed/)
    fireEvent.change(search, { target: { value: account(50) } })
    expect(screen.getByRole('status')).toHaveTextContent('1 chosen')
    fireEvent.change(search, { target: { value: account(99) } })
    expect(screen.getByRole('alert')).toHaveTextContent('your own wallet')
    expect(screen.getByRole('status')).toHaveTextContent('1 chosen')
  })
})
