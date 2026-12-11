import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { forgetAgent, keepAgent, loadKeptAgent } from "./agent-store";
import type { KeyStorage } from "./manager-key-store";

const WALLET: Address = "0x00000000000000000000000000000000000000A1";

const memory = (): KeyStorage & { slots: Map<string, string> } => {
  const slots = new Map<string, string>();
  return {
    slots,
    get: async (id) => slots.get(id) ?? null,
    set: async (id, value) => void slots.set(id, value),
    delete: async (id) => void slots.delete(id),
  };
};

describe("the kept agent record", () => {
  it("keeps the setup code, then the link code, by chain and wallet", async () => {
    const storage = memory();
    await keepAgent(13579, WALLET, { setupCode: "s", linkCode: null }, storage);
    expect(await loadKeptAgent(13579, WALLET, storage)).toEqual({
      setupCode: "s",
      linkCode: null,
    });
    await keepAgent(13579, WALLET, { setupCode: "s", linkCode: "l" }, storage);
    expect(
      // the wallet's address in any case finds the same record
      await loadKeptAgent(13579, WALLET.toLowerCase() as Address, storage),
    ).toEqual({ setupCode: "s", linkCode: "l" });
    expect(await loadKeptAgent(1155, WALLET, storage)).toBeNull();
  });

  it("forgets it", async () => {
    const storage = memory();
    await keepAgent(13579, WALLET, { setupCode: "s", linkCode: "l" }, storage);
    await forgetAgent(13579, WALLET, storage);
    expect(await loadKeptAgent(13579, WALLET, storage)).toBeNull();
  });

  it("reads an unreadable record as none", async () => {
    const storage = memory();
    await keepAgent(13579, WALLET, { setupCode: "s", linkCode: null }, storage);
    const [slot] = storage.slots.keys();
    storage.slots.set(slot, "{");
    expect(await loadKeptAgent(13579, WALLET, storage)).toBeNull();
    storage.slots.set(slot, JSON.stringify({ setupCode: 1 }));
    expect(await loadKeptAgent(13579, WALLET, storage)).toBeNull();
  });
});
