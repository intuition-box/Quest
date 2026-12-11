import { isHex, size, type Hex } from "viem";
import { z } from "zod";

import { PublisherError, withdrawRevoked } from "@/delegation/publisher.server";
import { getUser } from "@/lib/auth.server";

import type { Route } from "./+types/unpublish-delegations";

const bodySchema = z.object({
  tripleIds: z
    .array(
      z.string().refine((v) => isHex(v) && size(v) === 32, "not a term id"),
    )
    .min(1)
    .max(20),
});

/**
 * POST { tripleIds } → { withdrawals }
 * After a revocation: the Quest publisher withdraws its position from each
 * triple whose delegation is disabled on chain (ADR 0027). Triples still
 * active are left alone, whoever asks.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST")
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  if (!(await getUser(request)))
    return Response.json(
      { error: "Connect your wallet first." },
      { status: 401 },
    );
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Invalid request." }, { status: 400 });
  try {
    return Response.json({
      withdrawals: await withdrawRevoked(parsed.data.tripleIds as Hex[]),
    });
  } catch (e) {
    if (e instanceof PublisherError)
      return Response.json({ error: e.message }, { status: e.status });
    console.error("[publisher] withdraw failed", e);
    return Response.json(
      { error: "The Quest publisher could not withdraw." },
      { status: 500 },
    );
  }
}
