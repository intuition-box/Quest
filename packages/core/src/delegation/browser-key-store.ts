import type { Address } from "viem";

import type { BrowserKey } from "./browser-key";

/**
 * Where this browser keeps its key (ADR 0028): IndexedDB, one entry per chain
 * and voting account. The private key is a non-extractable CryptoKey: stored
 * as is, usable to sign, never readable as bytes, even by this code.
 */

const DB = "quest-browser-keys";
const STORE = "keys";

const entryId = (chainId: number, votingAccount: Address) =>
  `${chainId}:${votingAccount.toLowerCase()}`;

function open(): Promise<IDBDatabase> {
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

function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return open().then((db) =>
    new Promise<T>((resolve, reject) => {
      const req = op(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
    }).finally(() => db.close()),
  );
}

type Stored = { keyId: string; x: string; y: string; privateKey: CryptoKey };

/** The key this browser keeps for `votingAccount`, or null. */
export async function loadBrowserKey(
  chainId: number,
  votingAccount: Address,
): Promise<BrowserKey | null> {
  const stored = await run<Stored | undefined>("readonly", (s) =>
    s.get(entryId(chainId, votingAccount)),
  );
  return stored
    ? {
        keyId: stored.keyId,
        x: BigInt(stored.x),
        y: BigInt(stored.y),
        privateKey: stored.privateKey,
      }
    : null;
}

export async function saveBrowserKey(
  chainId: number,
  votingAccount: Address,
  key: BrowserKey,
): Promise<void> {
  const stored: Stored = {
    keyId: key.keyId,
    x: key.x.toString(),
    y: key.y.toString(),
    privateKey: key.privateKey,
  };
  await run("readwrite", (s) => s.put(stored, entryId(chainId, votingAccount)));
}

export async function deleteBrowserKey(
  chainId: number,
  votingAccount: Address,
): Promise<void> {
  await run("readwrite", (s) => s.delete(entryId(chainId, votingAccount)));
}
