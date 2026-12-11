// @vitest-environment node
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { createManagerKey } from "./manager-key";
import {
  clearPendingManagerKey,
  deleteManagerKey,
  loadManagerKey,
  loadPendingManagerKey,
  promotePendingManagerKey,
  saveManagerKey,
  savePendingManagerKey,
  type KeyStorage,
} from "./manager-key-store";

function memoryStorage(): KeyStorage & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get: async (id) => entries.get(id) ?? null,
    set: async (id, value) => void entries.set(id, value),
    delete: async (id) => void entries.delete(id),
  };
}

const wallet: Address = "0x0478C3b2C1Bd8a4bD1A1D0C7a7a0b0C0a0B00F74";

describe("the delegation account key store", () => {
  it("returns null when this browser keeps no key", async () => {
    expect(await loadManagerKey(13579, wallet, memoryStorage())).toBeNull();
  });

  it("keeps one key per chain and wallet, whatever the address case", async () => {
    const storage = memoryStorage();
    const key = createManagerKey();
    await saveManagerKey(13579, wallet, key, storage);
    expect(
      await loadManagerKey(13579, wallet.toLowerCase() as Address, storage),
    ).toEqual(key); // a lowercased address is still an Address
    expect(await loadManagerKey(1155, wallet, storage)).toBeNull();
    expect(
      await loadManagerKey(
        13579,
        "0x00000000000000000000000000000000000000aa",
        storage,
      ),
    ).toBeNull();
    expect([...storage.entries.keys()]).toEqual([
      `13579:${wallet.toLowerCase()}`,
    ]);
  });

  it("forgets a deleted key", async () => {
    const storage = memoryStorage();
    await saveManagerKey(13579, wallet, createManagerKey(), storage);
    await deleteManagerKey(13579, wallet, storage);
    expect(await loadManagerKey(13579, wallet, storage)).toBeNull();
  });

  it.each([
    ["not JSON", "{oops"],
    ["not an object", '"0x12"'],
    [
      "a short private key",
      JSON.stringify({ address: wallet, privateKey: "0x1234" }),
    ],
    [
      "a bad address",
      JSON.stringify({ address: "0x12", privateKey: `0x${"11".repeat(32)}` }),
    ],
    [
      "an address that is not the key",
      JSON.stringify({ address: wallet, privateKey: `0x${"11".repeat(32)}` }),
    ],
  ])("reads %s as no key", async (_case, raw) => {
    const storage = memoryStorage();
    storage.entries.set(`13579:${wallet.toLowerCase()}`, raw);
    expect(await loadManagerKey(13579, wallet, storage)).toBeNull();
  });
});

describe("the pending key slot", () => {
  it("keeps a pending key apart from the key in use", async () => {
    const storage = memoryStorage();
    const current = createManagerKey();
    const pending = createManagerKey();
    await saveManagerKey(13579, wallet, current, storage);
    await savePendingManagerKey(13579, wallet, pending, storage);
    expect(await loadManagerKey(13579, wallet, storage)).toEqual(current);
    expect(await loadPendingManagerKey(13579, wallet, storage)).toEqual(
      pending,
    );
    expect(await loadPendingManagerKey(1155, wallet, storage)).toBeNull();
  });

  it("promotes the pending key to the key in use and empties the slot", async () => {
    const storage = memoryStorage();
    const pending = createManagerKey();
    await saveManagerKey(13579, wallet, createManagerKey(), storage);
    await savePendingManagerKey(13579, wallet, pending, storage);
    await promotePendingManagerKey(13579, wallet, pending, storage);
    expect(await loadManagerKey(13579, wallet, storage)).toEqual(pending);
    expect(await loadPendingManagerKey(13579, wallet, storage)).toBeNull();
  });

  it("refuses to promote a key that is not the pending one", async () => {
    const storage = memoryStorage();
    const current = createManagerKey();
    await saveManagerKey(13579, wallet, current, storage);
    await savePendingManagerKey(13579, wallet, createManagerKey(), storage);
    await expect(
      promotePendingManagerKey(13579, wallet, createManagerKey(), storage),
    ).rejects.toThrow(/pending/);
    expect(await loadManagerKey(13579, wallet, storage)).toEqual(current);
  });

  it("clears the pending key only", async () => {
    const storage = memoryStorage();
    const current = createManagerKey();
    await saveManagerKey(13579, wallet, current, storage);
    await savePendingManagerKey(13579, wallet, createManagerKey(), storage);
    await clearPendingManagerKey(13579, wallet, storage);
    expect(await loadPendingManagerKey(13579, wallet, storage)).toBeNull();
    expect(await loadManagerKey(13579, wallet, storage)).toEqual(current);
  });
});
