import { z } from "zod";

import { PinError, pinThing } from "@/intuition/pin.server";
import { getUser } from "@/lib/auth.server";

import type { Route } from "./+types/pin-thing";

const httpsUrlOrEmpty = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => v === "" || /^https:\/\/\S+$/i.test(v), {
    message: "Must be an https:// link",
  });

const thingSchema = z.object({
  name: z.string().trim().min(1).max(500),
  description: z.string().trim().max(5000).default(""),
  image: httpsUrlOrEmpty.default(""),
  url: httpsUrlOrEmpty.default(""),
});

/**
 * POST { name, description?, image?, url? } → { uri: "ipfs://…" }
 * Pins atom metadata with the server's Intuition pin key. Connected wallets
 * only, so the key can't be used anonymously through this route.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  if (!(await getUser(request))) {
    return Response.json(
      { error: "Connect your wallet to submit." },
      { status: 401 },
    );
  }

  const parsed = thingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return Response.json(
      {
        error: `Invalid ${issue?.path.join(".") || "data"}: ${issue?.message}`,
      },
      { status: 400 },
    );
  }

  try {
    return Response.json({ uri: await pinThing(parsed.data) });
  } catch (e) {
    const status = e instanceof PinError ? e.status : 500;
    const message = e instanceof PinError ? e.message : "Pinning failed.";
    return Response.json({ error: message }, { status });
  }
}
