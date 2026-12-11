import { isAddress, isAddressEqual, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";

import type { ManagerKey } from "./manager-key";

/**
 * Where this browser keeps its delegation account key (ADR 0032): one entry per chain and
 * wallet, a JSON string behind a `KeyStorage`. The browser stores it in
 * IndexedDB; tests pass a storage of their own. The private key is stored in
 * the clear: see the trade-off in `manager-key.ts`.
 */

/** A string store: the seam between the key's record and where it lives. */
export type KeyStorage = {
  get(id: string): Promise<string | null>;
  set(id: string, value: string): Promise<void>;
  delete(id: string): Promise<void>;
};

const DB = "quest-manager-keys";
const STORE = "keys";

const entryId = (chainId: number, wallet: Address) =>
  `${chainId}:${wallet.toLowerCase()}`;
/** The slot of a key not yet a signer (ADR 0051 recovery): kept apart so the key in use is never overwritten early. */
const pendingId = (chainId: number, wallet: Address) =>
  `pending:${entryId(chainId, wallet)}`;

const storedKey = z.object({
  address: z.string().refine(isAddress),
  privateKey: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
});

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined")
      return reject(
        new Error("This browser cannot keep a signing key (no IndexedDB)."),
      );
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
  });
}

function runDb(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest,
): Promise<unknown> {
  return openDb().then((db) =>
    new Promise<unknown>((resolve, reject) => {
      const req = op(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
    }).finally(() => db.close()),
  );
}

/** The browser's storage: an IndexedDB object store of strings. */
export function indexedDbKeyStorage(): KeyStorage {
  return {
    get: async (id) => {
      const value = await runDb("readonly", (s) => s.get(id));
      return typeof value === "string" ? value : null;
    },
    set: async (id, value) => {
      await runDb("readwrite", (s) => s.put(value, id));
    },
    delete: async (id) => {
      await runDb("readwrite", (s) => s.delete(id));
    },
  };
}

/** The key this browser keeps for `wallet` on `chainId`, or null when none is kept or the record is unreadable. */
export async function loadManagerKey(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<ManagerKey | null> {
  return readKey(storage, entryId(chainId, wallet));
}

/** The key stored at `id`, or null when none is kept or the record is unreadable. */
async function readKey(
  storage: KeyStorage,
  id: string,
): Promise<ManagerKey | null> {
  const raw = await storage.get(id);
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = storedKey.safeParse(json);
  if (!parsed.success) return null;
  // isAddress and the regex above checked both shapes
  const key = {
    address: parsed.data.address as Address,
    privateKey: parsed.data.privateKey as ManagerKey["privateKey"],
  };
  // a record whose address is not its key's would make the app register one signer and sign as another
  return isAddressEqual(
    privateKeyToAccount(key.privateKey).address,
    key.address,
  )
    ? key
    : null;
}

const recordOf = (key: ManagerKey) =>
  JSON.stringify({ address: key.address, privateKey: key.privateKey });

/** Keeps `key` as this browser's key for `wallet` on `chainId`, replacing any other. */
export async function saveManagerKey(
  chainId: number,
  wallet: Address,
  key: ManagerKey,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.set(entryId(chainId, wallet), recordOf(key));
}

/** Forgets this browser's key for `wallet` on `chainId`. */
export async function deleteManagerKey(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.delete(entryId(chainId, wallet));
}

/**
 * Keeps a new key that is not a signer yet, beside the key in use. A recovery
 * creates it before the wallet sends it its float (ADR 0045), so an
 * interrupted recovery resumes with the same key and its float.
 */
export async function savePendingManagerKey(
  chainId: number,
  wallet: Address,
  key: ManagerKey,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.set(pendingId(chainId, wallet), recordOf(key));
}

/** The pending key for `wallet` on `chainId`, or null when none is kept or the record is unreadable. */
export function loadPendingManagerKey(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<ManagerKey | null> {
  return readKey(storage, pendingId(chainId, wallet));
}

/**
 * Makes the pending `key` the key in use, once the DA counts it a signer, and
 * empties the slot. `key` must be the pending one: a promotion never writes a
 * key the recovery did not set aside.
 */
export async function promotePendingManagerKey(
  chainId: number,
  wallet: Address,
  key: ManagerKey,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  const pending = await loadPendingManagerKey(chainId, wallet, storage);
  if (!pending || !isAddressEqual(pending.address, key.address))
    throw new Error(`${key.address} is not the pending key`);
  await saveManagerKey(chainId, wallet, pending, storage);
  await clearPendingManagerKey(chainId, wallet, storage);
}

/** Forgets the pending key for `wallet` on `chainId`; the key in use stays. */
export async function clearPendingManagerKey(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.delete(pendingId(chainId, wallet));
}
