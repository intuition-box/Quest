export interface PinnableThing {
  name: string;
  description?: string;
  /** public https image URL */
  image?: string;
  url?: string;
}

/**
 * Pins atom metadata (a schema.org Thing) to IPFS through the server
 * (/resources/pin-thing, Intuition pin API) and returns its `ipfs://` URI.
 * Extra keys such as `@context` / `@type` are ignored: the pin API adds them.
 */
export const hashDataToIPFS = async <T extends PinnableThing>(data: T) => {
  const response = await fetch("/resources/pin-thing", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: data.name,
      description: data.description ?? "",
      image: data.image ?? "",
      url: data.url ?? "",
    }),
  });
  const body = (await response.json().catch(() => null)) as {
    uri?: string;
    error?: string;
  } | null;

  if (!response.ok || !body?.uri) {
    throw new Error(
      `Could not save "${data.name}" to IPFS: ${body?.error ?? `HTTP ${response.status}`}`,
    );
  }

  return { value: data, ipfsHash: body.uri };
};
