import { isAddress, isAddressEqual, type Address } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

import type { ManagerKey } from './manager-key'

/**
 * Where this browser keeps its manager key (ADR 0032): one entry per chain and
 * wallet, a JSON string behind a `KeyStorage`. The browser stores it in
 * IndexedDB; tests pass a storage of their own. The private key is stored in
 * the clear: see the trade-off in `manager-key.ts`.
 */

/** A string store: the seam between the key's record and where it lives. */
export type KeyStorage = {
  get(id: string): Promise<string | null>
  set(id: string, value: string): Promise<void>
  delete(id: string): Promise<void>
}

const DB = 'quest-manager-keys'
const STORE = 'keys'

const entryId = (chainId: number, wallet: Address) => `${chainId}:${wallet.toLowerCase()}`

const storedKey = z.object({
  address: z.string().refine(isAddress),
  privateKey: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
})

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('This browser cannot keep a signing key (no IndexedDB).'))
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'))
  })
}

function runDb(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  return openDb().then(
    (db) =>
      new Promise<unknown>((resolve, reject) => {
        const req = op(db.transaction(STORE, mode).objectStore(STORE))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'))
      }).finally(() => db.close()),
  )
}

/** The browser's storage: an IndexedDB object store of strings. */
export function indexedDbKeyStorage(): KeyStorage {
  return {
    get: async (id) => {
      const value = await runDb('readonly', (s) => s.get(id))
      return typeof value === 'string' ? value : null
    },
    set: async (id, value) => void (await runDb('readwrite', (s) => s.put(value, id))),
    delete: async (id) => void (await runDb('readwrite', (s) => s.delete(id))),
  }
}

/** The key this browser keeps for `wallet` on `chainId`, or null when none is kept or the record is unreadable. */
export async function loadManagerKey(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<ManagerKey | null> {
  const raw = await storage.get(entryId(chainId, wallet))
  if (raw === null) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = storedKey.safeParse(json)
  if (!parsed.success) return null
  // isAddress and the regex above checked both shapes
  const key = { address: parsed.data.address as Address, privateKey: parsed.data.privateKey as ManagerKey['privateKey'] }
  // a record whose address is not its key's would make the app register one signer and sign as another
  return isAddressEqual(privateKeyToAccount(key.privateKey).address, key.address) ? key : null
}

/** Keeps `key` as this browser's key for `wallet` on `chainId`, replacing any other. */
export async function saveManagerKey(
  chainId: number,
  wallet: Address,
  key: ManagerKey,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.set(entryId(chainId, wallet), JSON.stringify({ address: key.address, privateKey: key.privateKey }))
}

/** Forgets this browser's key for `wallet` on `chainId`. */
export async function deleteManagerKey(chainId: number, wallet: Address, storage: KeyStorage = indexedDbKeyStorage()): Promise<void> {
  await storage.delete(entryId(chainId, wallet))
}
