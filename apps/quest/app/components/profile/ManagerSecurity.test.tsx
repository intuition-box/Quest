import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parseEther, type Address, type Hex } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import type { OwnKeyOutcome, ResignCandidate } from '@lib/hooks/useManagerSecurity'

import { BrowserKeys, RevokeEverything } from './ManagerSecurity'

// the UI package's barrel pulls Remix-only components from outside the app; a native checkbox stands in for the kit's
vi.mock('@0xintuition/buildproof_ui', () => ({
  Checkbox: ({ id, checked, onCheckedChange }: { id: string; checked: boolean; onCheckedChange: (v: boolean) => void }) => (
    <input type="checkbox" id={id} checked={checked} onChange={() => onCheckedChange(!checked)} />
  ),
}))
vi.mock('@lib/hooks/useAuth', () => ({ useAuth: () => ({ authenticated: true, login: () => {} }) }))

const DM: Address = '0xd0d0000000000000000000000000000000000001'
const LOST: Address = '0xa0a0000000000000000000000000000000000002'
const B: Address = '0xb0b0000000000000000000000000000000000003'
const C: Address = '0xc0c0000000000000000000000000000000000004'

const candidate = (hash: Hex, delegate: Address, recent: boolean): ResignCandidate => ({
  hash,
  kind: 'delegation',
  delegate,
  quest: null,
  cap: parseEther('1'),
  publishedAt: '2026-12-05T10:00:00Z',
  recent,
  // the form passes the publication through untouched: never read here
  publication: {} as ResignCandidate['publication'],
})

const OLD: Hex = `0x${'01'.repeat(32)}`
const NEW: Hex = `0x${'02'.repeat(32)}`

const securityHook = (recover = vi.fn(async (_input: unknown) => {})) =>
  ({
    data: {
      recovery: { kind: 'no-key', manager: { address: DM, wallet: DM, version: 1 } },
      keys: [{ address: LOST, thisDevice: false, addedAt: 12n }],
      revocable: true,
    },
    isLoading: false,
    error: null,
    revokeEverything: vi.fn(),
    resignCandidates: async () => [candidate(OLD, B, false), candidate(NEW, C, true)],
    recover,
    declareLost: vi.fn(async () => {}),
    resign: vi.fn(async () => {}),
    removeOwnKey: vi.fn(async (): Promise<OwnKeyOutcome> => ({ kind: 'removed', returned: { amount: parseEther('0.9'), hash: '0xbac0' } })),
  }) as unknown as Parameters<typeof BrowserKeys>[0]['security'] // the fields the cards read

describe('ManagerSecurity: the recovery’s tick list (ADR 0057)', () => {
  it('ticks the older delegations, leaves the recent ones unticked with a warning, and re-signs only the ticked', async () => {
    const recover = vi.fn(async (_input: unknown) => {})
    render(<BrowserKeys security={securityHook(recover)} />)
    await screen.findByText('Created recently: check it')
    const boxes = screen.getAllByRole('checkbox')
    // the key to remove, then the two delegations
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([false, true, false]) // checkbox inputs

    fireEvent.click(boxes[0])
    fireEvent.click(screen.getByRole('button', { name: 'Recover' }))
    await waitFor(() => expect(recover).toHaveBeenCalled())
    expect(recover.mock.calls[0][0]).toEqual({ remove: [LOST], float: parseEther('1'), resign: [OLD] })
  })

  it('names no wallet popup in the recovery, and says so once it succeeded', async () => {
    render(<BrowserKeys security={securityHook()} />)
    await screen.findByText('Created recently: check it')
    expect(screen.queryByText(/popup/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Recover' }))
    expect(screen.queryByText(/popup/i)).toBeNull() // the steps, while the transactions run
    expect((await screen.findByRole('status')).textContent).toMatch(/^Recovered: /)
    expect(screen.queryByRole('button', { name: 'Recover' })).toBeNull()
  })

  it('asks before revoking everything, and says what stops', async () => {
    const hook = securityHook()
    const { rerender } = render(<RevokeEverything security={hook} />)
    expect(screen.getByText(/every delegation you gave and the voices[\s\S]*entrusted to you stop/)).toBeTruthy()
    expect(screen.getByText(/a lost or stolen browser key is answered by “Declare lost”/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke everything' }))
    expect(hook.revokeEverything).not.toHaveBeenCalled()
    const confirm = screen.getByRole('button', { name: 'Yes, revoke everything' })
    expect(document.activeElement).toBe(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(hook.revokeEverything).toHaveBeenCalled())
    // the hook's data refreshed: nothing linked any more
    rerender(<RevokeEverything security={{ ...hook, data: hook.data && { ...hook.data, revocable: false } } as typeof hook} />) // the same hook, refreshed
    await screen.findByText('Revoked: your delegations and the voices entrusted to you no longer count.')
  })
})

describe('BrowserKeys: declare another device’s key lost (ADR 0081)', () => {
  const healthy = () => {
    const hook = securityHook()
    return {
      ...hook,
      data: { ...hook.data, recovery: { kind: 'healthy', manager: { address: DM, wallet: DM, version: 1 }, key: C }, keys: [{ address: C, thisDevice: true, addedAt: 10n }, { address: LOST, thisDevice: false, addedAt: 12n }] },
    } as typeof hook // the same hook, from a browser that keeps its key
  }

  it('offers it on another device’s key only, asks first, then lists what to re-sign and re-signs the ticked', async () => {
    const hook = healthy()
    render(<BrowserKeys security={hook} />)
    expect(screen.getAllByRole('button', { name: /^Declare lost: key / })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: `Declare lost: key ${LOST}` }))
    expect(hook.declareLost).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, declare it lost' }))
    await waitFor(() => expect(hook.declareLost).toHaveBeenCalledWith([LOST]))
    await screen.findByText('Created recently: check it')
    fireEvent.click(screen.getByRole('button', { name: 'Re-sign 1 ticked' }))
    await waitFor(() => expect(hook.resign).toHaveBeenCalled())
    expect(vi.mocked(hook.resign).mock.calls[0][1]).toEqual([OLD])
  })

  it('removes this browser’s own key after asking, and says where its gas went (ADR 0083)', async () => {
    const hook = healthy()
    render(<BrowserKeys security={hook} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove this browser’s key' }))
    expect(hook.removeOwnKey).not.toHaveBeenCalled()
    expect(screen.getByText(/What it signed stops counting/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))
    await waitFor(() => expect(hook.removeOwnKey).toHaveBeenCalled())
    expect((await screen.findByRole('status')).textContent).toMatch(/^This browser’s key is removed: 0\.9 t?TRUST back to your wallet\./)
  })

  it('gives focus back to “Remove this browser’s key” on Cancel', () => {
    render(<BrowserKeys security={healthy()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove this browser’s key' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Yes, remove it' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove this browser’s key' }))
  })

  it('says the key is removed but its gas stayed, no longer asking, once the refreshed data shows the key removed', async () => {
    const hook = healthy()
    vi.mocked(hook.removeOwnKey).mockResolvedValueOnce({
      kind: 'gas-kept',
      message: 'The key was removed, but its gas did not go back to your wallet (nonce too low); it is kept in this browser',
    })
    const { rerender } = render(<BrowserKeys security={hook} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove this browser’s key' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('button', { name: 'Yes, remove it' })).toBeNull()
    // the hook refreshed: this browser's key is no longer a signer
    rerender(<BrowserKeys security={{ ...hook, data: { ...hook.data, recovery: { kind: 'key-not-signer', manager: { address: DM, wallet: DM, version: 1 } }, keys: [{ address: LOST, thisDevice: false, addedAt: 12n }] } } as typeof hook} />) // the same hook, refreshed
    expect(screen.getByText(/its gas did not go back to your wallet .* kept in this browser/)).toBeTruthy()
  })

  it('shows one line once this browser recovered after removing its key', async () => {
    const hook = healthy()
    const { rerender } = render(<BrowserKeys security={hook} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove this browser’s key' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))
    await screen.findByText(/This browser’s key is removed/)
    const removed = { ...hook, data: { ...hook.data, recovery: { kind: 'no-key', manager: { address: DM, wallet: DM, version: 1 } }, keys: [{ address: LOST, thisDevice: false, addedAt: 12n }] } } as typeof hook // the same hook, refreshed
    rerender(<BrowserKeys security={removed} />)
    await screen.findByText('Created recently: check it')
    fireEvent.click(screen.getByRole('button', { name: 'Recover' }))
    await screen.findByText(/^Recovered: /)
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })

  it('offers no removal of its own key in a browser with no key', () => {
    render(<BrowserKeys security={securityHook()} />)
    expect(screen.queryByRole('button', { name: 'Remove this browser’s key' })).toBeNull()
  })

  it('shows the recovery, not “Declare lost”, in a browser with no key', () => {
    render(<BrowserKeys security={securityHook()} />)
    expect(screen.queryByRole('button', { name: /^Declare lost/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Recover' })).toBeTruthy()
  })
})

describe('ManagerSecurity: the modal’s sections (ADR 0087)', () => {
  it('asks for “Revoke everything” inside a danger zone that says what stops', () => {
    render(<RevokeEverything security={securityHook()} />)
    const zone = within(screen.getByRole('region', { name: 'Danger zone' }))
    expect(zone.getByText(/every delegation you gave and the voices[\s\S]*entrusted to you stop/)).toBeTruthy()
    fireEvent.click(zone.getByRole('button', { name: 'Revoke everything' }))
    expect(zone.getByRole('button', { name: 'Yes, revoke everything' })).toBeTruthy()
  })

  it('shows no danger zone once nothing is left to revoke', () => {
    const hook = securityHook()
    render(<RevokeEverything security={{ ...hook, data: hook.data && { ...hook.data, revocable: false } } as typeof hook} />) // the same hook, nothing linked
    expect(screen.queryByRole('region', { name: 'Danger zone' })).toBeNull()
  })

  it('lists the keys under “Browser keys”, the recovery under “Recovery” first, and what it is given between', () => {
    render(
      <BrowserKeys security={securityHook()}>
        <p>the browser account’s details</p>
      </BrowserKeys>,
    )
    const regions = screen.getAllByRole('region')
    expect(regions.map((r) => r.getAttribute('aria-labelledby') && document.getElementById(r.getAttribute('aria-labelledby') ?? '')?.textContent)).toEqual(['Recovery', 'Browser keys'])
    expect(within(regions[0]).getByRole('button', { name: 'Recover' })).toBeTruthy()
    expect(regions[0].compareDocumentPosition(screen.getByText('the browser account’s details')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(regions[1]).getByRole('list', { name: 'Browser keys' })).toBeTruthy()
  })
})
