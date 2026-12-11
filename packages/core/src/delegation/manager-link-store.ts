import { getAddress, type Address } from "viem";
import { z } from "zod";

import type { ManagerLinkReader } from "./active-manager";
import { indexedDbKeyStorage, type KeyStorage } from "./manager-key-store";
import {
  decodeManagerPublication,
  encodeManagerPublication,
} from "./publication";
import type { SignedDelegation } from "./signing";

/**
 * The manager link this browser had the wallet sign, kept beside the delegation account
 * key (spec/plan/delegation-account.md "Setup"). Readers find a wallet's DA
 * through its published link (ADR 0053), and the indexer serves it some
 * seconds after publication, or never if publishing failed: kept here, the
 * link counts at once, so a setup interrupted after the signature resumes
 * without asking for it again (ADR 0042) and the own vote can use it before
 * the indexer does. `activeManager` still checks the wallet's signature and
 * that the link is live, as for a published one.
 */

/** The kept link, and whether its publication went through. */
export type KeptManagerLink = { link: SignedDelegation; published: boolean };

const slotId = (chainId: number, wallet: Address) =>
  `link:${chainId}:${wallet.toLowerCase()}`;

const record = z.object({ published: z.boolean(), payload: z.string() });

/** Keeps `link`, the wallet's newly signed manager link, as not yet published. */
export async function keepManagerLink(
  chainId: number,
  wallet: Address,
  link: SignedDelegation,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await keepRecord(chainId, wallet, link, false, storage);
}

async function keepRecord(
  chainId: number,
  wallet: Address,
  link: SignedDelegation,
  published: boolean,
  storage: KeyStorage,
): Promise<void> {
  const owner = getAddress(wallet);
  // the payload a publication pins: one codec for the link kept and the link published
  const { description } = encodeManagerPublication({
    chainId,
    kind: "manager-link",
    from: owner,
    to: owner,
    delegation: link,
  });
  await storage.set(
    slotId(chainId, wallet),
    JSON.stringify({ published, payload: description }),
  );
}

/** The kept link of `wallet` on `chainId`, or null when none is kept or the record is unreadable. */
export async function loadKeptManagerLink(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<KeptManagerLink | null> {
  const raw = await storage.get(slotId(chainId, wallet));
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = record.safeParse(json);
  if (!parsed.success) return null;
  const publication = decodeManagerPublication(parsed.data.payload);
  if (
    publication?.kind !== "manager-link" ||
    publication.chainId !== chainId ||
    publication.from !== getAddress(wallet)
  )
    return null;
  return { link: publication.delegation, published: parsed.data.published };
}

/** Records that the kept link was published; nothing when none is kept. */
export async function markKeptManagerLinkPublished(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  const kept = await loadKeptManagerLink(chainId, wallet, storage);
  if (kept) await keepRecord(chainId, wallet, kept.link, true, storage);
}

/** Forgets the kept link of `wallet` on `chainId`. */
export async function forgetKeptManagerLink(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.delete(slotId(chainId, wallet));
}

/** `reader`'s published links of a wallet, plus the one kept here when the indexer does not serve it yet. */
export function keptLinkReader(
  reader: ManagerLinkReader,
  {
    chainId,
    storage = indexedDbKeyStorage(),
  }: { chainId: number; storage?: KeyStorage },
): ManagerLinkReader {
  return {
    async managerLinksOf(wallet) {
      const [published, kept] = await Promise.all([
        reader.managerLinksOf(wallet),
        loadKeptManagerLink(chainId, wallet, storage),
      ]);
      if (
        !kept ||
        published.some(
          (l) => l.hash.toLowerCase() === kept.link.hash.toLowerCase(),
        )
      )
        return published;
      return [...published, kept.link];
    },
  };
}
