// @vitest-environment node
import { ROOT_AUTHORITY } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import type { Address, Hex } from "viem";
import { describe, expect, it } from "vitest";

import type { ManagerLinkReader } from "./active-manager";
import type { KeyStorage } from "./manager-key-store";
import {
  keptLinkReader,
  loadKeptManagerLink,
  markKeptManagerLinkPublished,
  forgetKeptManagerLink,
  keepManagerLink,
} from "./manager-link-store";
import type { SignedDelegation } from "./signing";

function memoryStorage(): KeyStorage & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get: async (id) => entries.get(id) ?? null,
    set: async (id, value) => void entries.set(id, value),
    delete: async (id) => void entries.delete(id),
  };
}

const wallet: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const other: Address = "0x868fE5943fc9F1f515b72601951eFA20B693Daf0";

/** A signed root delegation: the shape of a manager link, its terms beside the point here. */
function signedLink(salt: Hex): SignedDelegation {
  const delegation = {
    delegate: "0x00000000000000000000000000000000000000d1" as Address,
    delegator: "0x00000000000000000000000000000000000000a1" as Address,
    authority: ROOT_AUTHORITY as Hex, // the SDK types its root authority as a plain string
    caveats: [
      {
        enforcer: "0x00000000000000000000000000000000000000e1" as Address,
        terms: "0x1234" as Hex,
        args: "0x" as Hex,
      },
    ],
    salt,
    signature: `0x${"11".repeat(65)}` as Hex,
  };
  return { ...delegation, hash: getDelegationHashOffchain(delegation) };
}

const LINK = signedLink(`0x${"01".repeat(32)}`);

describe("the manager link this browser signed, kept until the indexer serves it (ADR 0042)", () => {
  it("keeps the signed link per chain and wallet, unpublished at first", async () => {
    const storage = memoryStorage();
    expect(await loadKeptManagerLink(13579, wallet, storage)).toBeNull();
    await keepManagerLink(13579, wallet, LINK, storage);
    const kept = await loadKeptManagerLink(
      13579,
      wallet.toLowerCase() as Address,
      storage,
    ); // a lowercased address is still an Address
    expect(kept?.published).toBe(false);
    expect(kept?.link.hash).toBe(LINK.hash);
    expect(kept?.link.signature).toBe(LINK.signature);
    expect(await loadKeptManagerLink(1155, wallet, storage)).toBeNull();
    expect(await loadKeptManagerLink(13579, other, storage)).toBeNull();
  });

  it("records that the link was published, then forgets it", async () => {
    const storage = memoryStorage();
    await keepManagerLink(13579, wallet, LINK, storage);
    await markKeptManagerLinkPublished(13579, wallet, storage);
    expect((await loadKeptManagerLink(13579, wallet, storage))?.published).toBe(
      true,
    );
    await forgetKeptManagerLink(13579, wallet, storage);
    expect(await loadKeptManagerLink(13579, wallet, storage)).toBeNull();
  });

  it("reads an unreadable record as none", async () => {
    const storage = memoryStorage();
    await storage.set(`link:13579:${wallet.toLowerCase()}`, "{not json");
    expect(await loadKeptManagerLink(13579, wallet, storage)).toBeNull();
    await storage.set(
      `link:13579:${wallet.toLowerCase()}`,
      JSON.stringify({ published: true, payload: "{}" }),
    );
    expect(await loadKeptManagerLink(13579, wallet, storage)).toBeNull();
  });

  it("adds the kept link to the published ones, once, and only for its wallet", async () => {
    const storage = memoryStorage();
    const published = signedLink(`0x${"02".repeat(32)}`);
    const reader: ManagerLinkReader = {
      managerLinksOf: async (w) => (w === wallet ? [published, LINK] : []),
    };
    await keepManagerLink(13579, wallet, LINK, storage);
    const merged = keptLinkReader(reader, { chainId: 13579, storage });
    expect((await merged.managerLinksOf(wallet)).map((l) => l.hash)).toEqual([
      published.hash,
      LINK.hash,
    ]);
    expect(await merged.managerLinksOf(other)).toEqual([]);

    const unindexed = keptLinkReader(
      { managerLinksOf: async () => [] },
      { chainId: 13579, storage },
    );
    expect((await unindexed.managerLinksOf(wallet)).map((l) => l.hash)).toEqual(
      [LINK.hash],
    );
  });
});
