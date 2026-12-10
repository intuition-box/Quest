import { getAddress } from "viem";
import { z } from "zod";

import {
  PublisherError,
  publishDelegation,
  publishThroughManager,
} from "@/delegation/publisher.server";
import { getUser } from "@/lib/auth.server";

import type { Route } from "./+types/publish-delegation";

const bodySchema = z.object({
  /** The publication's JSON, as `encodeManagerPublication` (or, deprecated, `encodePublication`) writes it in the pinned Thing's description. */
  payload: z.string().min(2).max(20_000),
  /**
   * 2: a link of a chain through the delegation manager (ADRs 0041, 0050,
   * 0053). Absent: the wallet model, for today's hooks.
   * TODO(2026-12-08, Wieedze): the version-1 path goes when the hooks switch in step 5 (ADR 0047).
   */
  version: z.literal(2).optional(),
});

/**
 * POST { payload, version? } → { publisher, tripleId, atoms, triple, transactions[, accountLinks] }
 * The Quest publisher shares a signed delegation, relay or manager link on the
 * graph with its own wallet (ADR 0027). A refusal of a version-2 payload
 * comes back as { error, refusal } with a 4xx status, `refusal` a typed
 * reason the client shows. 503 when the publisher is not available here: the
 * app then publishes from the signer's wallet, as before.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST")
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  const user = await getUser(request);
  if (!user)
    return Response.json(
      { error: "Connect your wallet first." },
      { status: 401 },
    );
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Invalid request." }, { status: 400 });
  const requester = getAddress(user.wallet.address);
  try {
    if (parsed.data.version === 2) {
      const outcome = await publishThroughManager(
        parsed.data.payload,
        requester,
      );
      if (!outcome.ok)
        return Response.json(
          { error: outcome.message, refusal: outcome.refusal },
          { status: outcome.status },
        );
      return Response.json(outcome.result);
    }
    return Response.json(
      await publishDelegation(parsed.data.payload, requester),
    );
  } catch (e) {
    if (e instanceof PublisherError)
      return Response.json({ error: e.message }, { status: e.status });
    console.error("[publisher] publish failed", e);
    return Response.json(
      { error: "The Quest publisher could not publish it." },
      { status: 500 },
    );
  }
}
