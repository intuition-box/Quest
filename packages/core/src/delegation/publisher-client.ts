import type { Hex } from "viem";
import { z } from "zod";

import {
  encodeManagerPublication,
  type ManagerPublication,
} from "./publication";

/**
 * The app's side of the Quest publisher (ADR 0027): it asks
 * `/resources/publish-delegation` to share a signed delegation, relay or
 * manager link with the v2 payload (ADRs 0050, 0053), and asks
 * `/resources/unpublish-delegations` to withdraw its position from revoked
 * claims. The publisher may be absent or out of funds: the caller then
 * publishes from the signer's wallet.
 */

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);

const answerSchema = z.object({
  tripleId: hex.optional(),
  atoms: z.array(z.enum(["delegation", "account"])).nullable(),
  triple: z.boolean(),
  transactions: z.array(
    z.object({ part: z.enum(["atoms", "triple", "stake"]), hash: hex }),
  ),
});

/** What the publisher did: the atoms and triple it created (null and false when they existed), its transactions. */
export type PublisherAnswer = {
  tripleId: Hex | null;
  atoms: Array<"delegation" | "account"> | null;
  triple: boolean;
  transactions: Array<{ part: "atoms" | "triple" | "stake"; hash: Hex }>;
};

export type PublisherOutcome =
  | ({ kind: "published" } & PublisherAnswer)
  /** It refused the publication: publishing it from the wallet would not help. */
  | { kind: "refused"; message: string }
  /** Not configured here, out of funds, down: the wallet publishes. */
  | { kind: "unavailable" };

/** The statuses that carry a refusal of this publication rather than an outage. */
const REFUSALS = new Set([400, 401, 403, 409, 422, 429]);

/** Asks the Quest publisher to share `publication` (payload version 2). */
export async function askPublisher(
  publication: ManagerPublication,
  fetchFn: typeof fetch = fetch,
): Promise<PublisherOutcome> {
  const { description } = encodeManagerPublication(publication);
  let res: Response;
  try {
    res = await fetchFn("/resources/publish-delegation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: description, version: 2 }),
    });
  } catch {
    return { kind: "unavailable" };
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) {
    const parsed = answerSchema.safeParse(body);
    if (!parsed.success) return { kind: "unavailable" };
    const { tripleId, atoms, triple, transactions } = parsed.data;
    // every hex field was checked by the schema above
    return {
      kind: "published",
      tripleId: (tripleId as Hex | undefined) ?? null,
      atoms,
      triple,
      transactions: transactions as PublisherAnswer["transactions"],
    };
  }
  if (REFUSALS.has(res.status)) {
    const error = z.object({ error: z.string() }).safeParse(body);
    return {
      kind: "refused",
      message: error.success
        ? error.data.error
        : `The Quest publisher refused it (HTTP ${res.status}).`,
    };
  }
  return { kind: "unavailable" };
}

/** After a revocation: the Quest publisher withdraws its position from these claims. Best effort, never throws. */
export function askUnpublish(
  tripleIds: ReadonlyArray<Hex | undefined>,
  fetchFn: typeof fetch = fetch,
): void {
  const ids = tripleIds.filter((id): id is Hex => !!id);
  if (ids.length === 0) return;
  void fetchFn("/resources/unpublish-delegations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tripleIds: ids }),
  }).catch(() => undefined);
}
