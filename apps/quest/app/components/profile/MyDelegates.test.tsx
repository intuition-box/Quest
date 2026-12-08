import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ChangeEvent } from 'react'
import type { Hex } from 'viem'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MyDelegates } from './MyDelegates'

// the UI package's barrel pulls Remix-only components from outside the app; the editor uses only its slider
vi.mock('@0xintuition/buildproof_ui', () => ({ MultiSlider: () => null }))
// the picker searches the indexer; a plain input stands in for it, as the user types an address
vi.mock('@components/quest/AccountPicker', () => ({
  AccountPicker: ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) => (
    <input id={id} value={value} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)} />
  ),
  addressGradient: () => '',
  shortAddress: (a: string) => a,
}))
vi.mock('@lib/hooks/useAuth', () => ({ useAuth: () => ({ authenticated: true, login: () => {} }) }))
vi.mock('@lib/intuition', () => ({ useProtocolConfig: () => ({ data: undefined }) }))
vi.mock('@lib/hooks/useAccountNames', () => ({ useAccountNames: () => ({ nameOf: (a: string) => a }) }))
vi.mock('@lib/hooks/useDelegateSignals', () => ({ useDelegateSignals: () => ({ signals: {}, isLoading: false, error: null }) }))

const COLLECTION: Hex = `0x${'c0'.repeat(32)}`
const QUEST: Hex = `0x${'0a'.repeat(32)}`
const B = '0xb0b0000000000000000000000000000000000002'
const C = '0xc0c0000000000000000000000000000000000003'
const A = '0xa0a0000000000000000000000000000000000001'

/** The hook with no live delegation: the editor starts empty. */
const hook = {
  collectionId: COLLECTION,
  publisher: null,
  data: { kind: 'found', wallet: A, delegations: [], totalPerQuest: 0n, relays: [], voices: [] },
  isLoading: false,
  error: null,
  save: vi.fn(),
  revoke: vi.fn(),
  passOnPlan: () => null,
  passOn: vi.fn(),
} as unknown as Parameters<typeof MyDelegates>[0]['hook'] // the fields the editor reads

const add = (address: string) => {
  fireEvent.change(screen.getByLabelText('Add a delegate'), { target: { value: address } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
}

afterEach(() => vi.restoreAllMocks())

describe('MyDelegates: the editor’s rows (PR #21 review, finding 10)', () => {
  it('gives every added row its own key, after a row was removed', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <MyDelegates
        hook={hook}
        funded
        quests={[{ id: QUEST, title: 'Quest 1' }]}
        isMember={() => false}
        signalSource={{ quests: [], curveId: '1' }}
      />,
    )
    add(B)
    add(C)
    // C limited to one quest, B removed: C is again the second row added to a list of one
    fireEvent.change(screen.getAllByLabelText('Quests')[1], { target: { value: QUEST } })
    fireEvent.click(screen.getByRole('button', { name: `Remove ${B}` }))
    add(C)
    expect(screen.getAllByLabelText('Quests')).toHaveLength(2)
    expect(errors.mock.calls.some((args) => args.some((a) => String(a).includes('same key')))).toBe(false)
  })

  it('lists two relays of one carrier to one delegate on one domain, each under its own key', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const relay = (n: string, cap: bigint) => ({ hash: `0x${n.repeat(64)}`, carrier: B, delegate: C, domainId: COLLECTION, cap })
    const given = {
      hash: `0x${'a'.repeat(64)}`,
      delegate: B,
      domainId: COLLECTION,
      cap: 10n ** 18n,
      tripleId: `0x${'d'.repeat(64)}`,
      delegation: {},
      relays: [relay('1', 10n ** 17n), relay('2', 2n * 10n ** 17n)],
    }
    render(
      <MyDelegates
        hook={{ ...hook, data: { ...hook.data, delegations: [given], totalPerQuest: given.cap } } as typeof hook} // a live delegation with two relays
        funded
        quests={[]}
        isMember={() => false}
        signalSource={{ quests: [], curveId: '1' }}
      />,
    )
    expect(screen.getAllByText(/relayed it to/)).toHaveLength(2)
    expect(errors.mock.calls.some((args) => args.some((a) => String(a).includes('same key')))).toBe(false)
  })

  it('after a save stopped midway, keeps the edit, says what landed and what is left, and offers the retry (finding 5)', async () => {
    const save = vi.fn(async () => ({
      kind: 'interrupted' as const,
      message: 'network down',
      done: 1,
      left: { revoke: 0, sign: 1, revokeRelays: 0, signRelays: 0 },
      rows: [{ delegate: B, percent: 100, domainId: COLLECTION }],
    }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <MyDelegates hook={{ ...hook, save } as typeof hook} funded quests={[]} isMember={() => false} signalSource={{ quests: [], curveId: '1' }} />,
    )
    add(B)
    fireEvent.change(screen.getByLabelText(/Total per quest/), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign and publish' }))
    await waitFor(() => expect(screen.getAllByText(/Left: 1 delegation\. Retrying runs only these\./).length).toBeGreaterThan(0))
    expect(screen.getAllByText('Stopped: network down').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Retry the remaining steps' })).toBeTruthy()
    expect(screen.getAllByLabelText('Quests')).toHaveLength(1)
  })

  it('starts over when the connected wallet changes: no row, no stopped save of the previous wallet', async () => {
    const save = vi.fn(async () => ({
      kind: 'interrupted' as const,
      message: 'network down',
      done: 0,
      left: { revoke: 0, sign: 1, revokeRelays: 0, signRelays: 0 },
      rows: [{ delegate: B, percent: 100, domainId: COLLECTION }],
    }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const props = { funded: true, quests: [], isMember: () => false, signalSource: { quests: [], curveId: '1' } }
    // the empty hook with a save that stops: same shape, another mock
    const view = render(<MyDelegates hook={{ ...hook, save } as typeof hook} {...props} />)
    // wallet A picks B, saves, and the save stops midway
    add(B)
    fireEvent.change(screen.getByLabelText(/Total per quest/), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign and publish' }))
    await waitFor(() => expect(screen.getAllByText('Stopped: network down').length).toBeGreaterThan(0))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    // the user switches to wallet B, which has no delegation either: the same empty hook, read for B
    const other = { ...hook, save, data: { ...hook.data, wallet: B } } as unknown as typeof hook
    view.rerender(<MyDelegates hook={other} {...props} />)
    expect(screen.queryAllByLabelText('Quests')).toHaveLength(0)
    expect(screen.queryByText(/Stopped: network down/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry the remaining steps' })).toBeNull()
    expect(screen.getByLabelText(/Total per quest/)).toHaveProperty('value', '')
  })

  it('refuses the connected wallet as its own delegate, before any save', () => {
    render(<MyDelegates hook={hook} funded quests={[]} isMember={() => false} signalSource={{ quests: [], curveId: '1' }} />)
    fireEvent.change(screen.getByLabelText('Add a delegate'), { target: { value: A } })
    expect(screen.getByText('You can’t delegate to yourself.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true)
  })

  it('after a wallet with a live delegation, shows no row for the next wallet, through its loading (PR #35 review)', () => {
    const given = { hash: `0x${'a'.repeat(64)}`, delegate: B, domainId: COLLECTION, cap: 10n ** 18n, tripleId: `0x${'d'.repeat(64)}`, delegation: {}, relays: [] }
    const props = { funded: true, quests: [], isMember: () => false, signalSource: { quests: [], curveId: '1' } }
    // wallet A delegated to B
    const view = render(
      <MyDelegates hook={{ ...hook, data: { ...hook.data, delegations: [given], totalPerQuest: given.cap } } as unknown as typeof hook} {...props} />, // the empty hook with one live delegation
    )
    expect(screen.getAllByLabelText('Quests')).toHaveLength(1)
    // the wallet switches to B: its delegations load, then none are found
    view.rerender(<MyDelegates hook={{ ...hook, data: undefined } as typeof hook} {...props} />) // loading
    view.rerender(<MyDelegates hook={{ ...hook, data: { ...hook.data, wallet: B } } as unknown as typeof hook} {...props} />) // the empty hook, read for B
    expect(screen.queryAllByLabelText('Quests')).toHaveLength(0)
    expect(screen.getByLabelText(/Total per quest/)).toHaveProperty('value', '')
  })
})
