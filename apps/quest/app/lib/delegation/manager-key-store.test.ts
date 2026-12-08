// @vitest-environment node
import type { Address } from 'viem'
import { describe, expect, it } from 'vitest'

import { createManagerKey } from './manager-key'
import { deleteManagerKey, loadManagerKey, saveManagerKey, type KeyStorage } from './manager-key-store'

function memoryStorage(): KeyStorage & { entries: Map<string, string> } {
  const entries = new Map<string, string>()
  return {
    entries,
    get: async (id) => entries.get(id) ?? null,
    set: async (id, value) => void entries.set(id, value),
    delete: async (id) => void entries.delete(id),
  }
}

const wallet: Address = '0x0478C3b2C1Bd8a4bD1A1D0C7a7a0b0C0a0B00F74'

describe('the manager key store', () => {
  it('returns null when this browser keeps no key', async () => {
    expect(await loadManagerKey(13579, wallet, memoryStorage())).toBeNull()
  })

  it('keeps one key per chain and wallet, whatever the address case', async () => {
    const storage = memoryStorage()
    const key = createManagerKey()
    await saveManagerKey(13579, wallet, key, storage)
    expect(await loadManagerKey(13579, wallet.toLowerCase() as Address, storage)).toEqual(key) // a lowercased address is still an Address
    expect(await loadManagerKey(1155, wallet, storage)).toBeNull()
    expect(await loadManagerKey(13579, '0x00000000000000000000000000000000000000aa', storage)).toBeNull()
    expect([...storage.entries.keys()]).toEqual([`13579:${wallet.toLowerCase()}`])
  })

  it('forgets a deleted key', async () => {
    const storage = memoryStorage()
    await saveManagerKey(13579, wallet, createManagerKey(), storage)
    await deleteManagerKey(13579, wallet, storage)
    expect(await loadManagerKey(13579, wallet, storage)).toBeNull()
  })

  it.each([
    ['not JSON', '{oops'],
    ['not an object', '"0x12"'],
    ['a short private key', JSON.stringify({ address: wallet, privateKey: '0x1234' })],
    ['a bad address', JSON.stringify({ address: '0x12', privateKey: `0x${'11'.repeat(32)}` })],
    ['an address that is not the key', JSON.stringify({ address: wallet, privateKey: `0x${'11'.repeat(32)}` })],
  ])('reads %s as no key', async (_case, raw) => {
    const storage = memoryStorage()
    storage.entries.set(`13579:${wallet.toLowerCase()}`, raw)
    expect(await loadManagerKey(13579, wallet, storage)).toBeNull()
  })
})
