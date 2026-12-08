import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { parseEther, type Address, type Hex } from 'viem'
import { describe, expect, it, vi } from 'vitest'

import type { ResignCandidate } from '@lib/hooks/useManagerSecurity'

import { ManagerSecurity } from './ManagerSecurity'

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
  }) as unknown as Parameters<typeof ManagerSecurity>[0]['security'] // the fields the section reads

describe('ManagerSecurity: the recovery’s tick list (ADR 0057)', () => {
  it('ticks the older delegations, leaves the recent ones unticked with a warning, and re-signs only the ticked', async () => {
    const recover = vi.fn(async (_input: unknown) => {})
    render(<ManagerSecurity security={securityHook(recover)} />)
    await screen.findByText('Created recently: check it')
    const boxes = screen.getAllByRole('checkbox')
    // the key to remove, then the two delegations
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([false, true, false]) // checkbox inputs

    fireEvent.click(boxes[0])
    fireEvent.click(screen.getByRole('button', { name: 'Recover' }))
    await waitFor(() => expect(recover).toHaveBeenCalled())
    expect(recover.mock.calls[0][0]).toEqual({ remove: [LOST], float: parseEther('1'), resign: [OLD] })
  })

  it('asks before revoking everything, and says what stops', async () => {
    const hook = securityHook()
    const { rerender } = render(<ManagerSecurity security={hook} />)
    expect(screen.getByText(/every delegation you gave and the voices entrusted to you stop\. One wallet popup\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke everything' }))
    expect(hook.revokeEverything).not.toHaveBeenCalled()
    const confirm = screen.getByRole('button', { name: 'Yes, revoke everything' })
    expect(document.activeElement).toBe(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(hook.revokeEverything).toHaveBeenCalled())
    // the hook's data refreshed: nothing linked any more
    rerender(<ManagerSecurity security={{ ...hook, data: hook.data && { ...hook.data, revocable: false } } as typeof hook} />)
    await screen.findByText('Revoked: your delegations and the voices entrusted to you no longer count.')
  })
})
