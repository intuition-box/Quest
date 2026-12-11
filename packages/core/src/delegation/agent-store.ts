import type { Address } from "viem";
import { z } from "zod";

import { indexedDbKeyStorage, type KeyStorage } from "./manager-key-store";

/**
 * What this browser keeps of the wallet's agent (ADR 0103): the setup code
 * the member pasted and the link code of the agent links in force. Both are
 * kept as the codes themselves, so a kept record is read and checked exactly
 * as a pasted one (`decodeSetupCode`, `decodeLinkCode`). Neither holds a key:
 * they are signed delegations, of no use to anyone but the agent key.
 *
 * Another browser does not see them: the member pastes the setup code there
 * again, which the agent skill prints on request.
 */
export interface KeptAgent {
  setupCode: string;
  /** Null until the wallet signs the first agent links, and after the agent is stopped. */
  linkCode: string | null;
}

const slotId = (chainId: number, wallet: Address) =>
  `agent:${chainId}:${wallet.toLowerCase()}`;

const record = z.object({
  setupCode: z.string(),
  linkCode: z.string().nullable(),
});

/** Keeps the wallet's agent record, replacing the one kept before. */
export async function keepAgent(
  chainId: number,
  wallet: Address,
  agent: KeptAgent,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.set(slotId(chainId, wallet), JSON.stringify(agent));
}

/** The kept agent record of `wallet` on `chainId`; null when none is kept or it is unreadable. */
export async function loadKeptAgent(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<KeptAgent | null> {
  const raw = await storage.get(slotId(chainId, wallet));
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = record.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** Forgets the wallet's agent record. */
export async function forgetAgent(
  chainId: number,
  wallet: Address,
  storage: KeyStorage = indexedDbKeyStorage(),
): Promise<void> {
  await storage.delete(slotId(chainId, wallet));
}
