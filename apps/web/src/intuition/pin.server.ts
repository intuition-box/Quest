/**
 * Server-only IPFS pinning through the Intuition pin API.
 * The key comes from the runtime environment (INTUITION_PIN_API_KEY) and never
 * reaches the browser: the client calls /resources/pin-thing instead.
 */
const PIN_API_URL = "https://pin.intuition.systems/v1/graphql";

const PIN_THING = `mutation pinThing($name: String!, $description: String!, $image: String!, $url: String!) {
  pinThing(thing: { name: $name, description: $description, image: $image, url: $url }) { uri }
}`;

export interface Thing {
  name: string;
  description: string;
  /** public https URL, or "" */
  image: string;
  /** public https URL, or "" */
  url: string;
}

export class PinError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Pins a schema.org Thing and returns its `ipfs://` URI. */
export async function pinThing(thing: Thing): Promise<string> {
  const apiKey = process.env.INTUITION_PIN_API_KEY;
  if (!apiKey) {
    throw new PinError("IPFS pinning is not configured on this server.", 503);
  }

  let res: Response;
  try {
    res = await fetch(PIN_API_URL, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: apiKey },
      // every field is sent, empty strings included: the pin API requires them
      body: JSON.stringify({ query: PIN_THING, variables: thing }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new PinError("The IPFS pinning service did not respond.", 502);
  }

  const body = (await res.json().catch(() => null)) as {
    data?: { pinThing?: { uri?: string } };
    errors?: { message: string }[];
  } | null;
  const uri = body?.data?.pinThing?.uri;
  if (!res.ok || !uri?.startsWith("ipfs://")) {
    console.error(
      "[pin] pinThing failed",
      res.status,
      body?.errors?.[0]?.message,
    );
    throw new PinError("The IPFS pinning service rejected the request.", 502);
  }
  return uri;
}
