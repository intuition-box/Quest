// @vitest-environment node
import { RouterContextProvider } from "react-router";

import { describe, expect, it, vi } from "vitest";

import { WALLET_COOKIE } from "@/lib/wallet-cookie";

/*
 * The route is a seam: it hands version-2 payloads to `publishThroughManager`
 * and the rest to the deprecated version-1 path, and turns a refusal into a
 * 4xx with its typed reason. The publisher is stubbed here; its own tests
 * (`.server/publisher.test.ts`) mock only the network.
 */

const publisher = vi.hoisted(() => ({
  publishThroughManager: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  publishDelegation: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));
vi.mock("@/delegation/publisher.server", () => ({
  ...publisher,
  PublisherError: class PublisherError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));

// auth.ts's redirect helpers pull the UI kit, which does not load under vitest; the cookie read stays real
vi.mock("@/lib/misc", () => ({ combineHeaders: () => new Headers() }));
vi.mock("@/lib/redirect", () => ({ getRedirectToUrl: () => "/" }));

const { action } = await import("./publish-delegation");

const WALLET = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const post = (body: unknown, cookie = `${WALLET_COOKIE}=${WALLET}`) => {
  const request = new Request(
    "http://quest.test/resources/publish-delegation",
    {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return action({
    request,
    url: new URL(request.url),
    pattern: "/resources/publish-delegation",
    params: {},
    context: new RouterContextProvider(),
  });
};

describe("POST /resources/publish-delegation", () => {
  it("sends a version-2 payload to the v2 path with the cookie’s wallet, and returns its result", async () => {
    publisher.publishThroughManager.mockResolvedValueOnce({
      ok: true,
      result: { tripleId: "0x01" },
    });
    const response = await post({ payload: '{"v":2}', version: 2 });
    expect(publisher.publishThroughManager).toHaveBeenCalledWith(
      '{"v":2}',
      WALLET,
    );
    expect(publisher.publishDelegation).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tripleId: "0x01" });
  });

  it("returns a refusal as its status with the typed reason the client shows", async () => {
    publisher.publishThroughManager.mockResolvedValueOnce({
      ok: false,
      refusal: { kind: "not-a-signer", account: WALLET },
      message: "Only a signer…",
      status: 403,
    });
    const response = await post({ payload: '{"v":2}', version: 2 });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Only a signer…",
      refusal: { kind: "not-a-signer", account: WALLET },
    });
  });

  it("keeps the version-1 path for today’s hooks when no version is sent", async () => {
    publisher.publishDelegation.mockResolvedValueOnce({ tripleId: "0x02" });
    const response = await post({ payload: '{"v":1}' });
    expect(publisher.publishDelegation).toHaveBeenCalledWith('{"v":1}', WALLET);
    expect(await response.json()).toEqual({ tripleId: "0x02" });
  });

  it("refuses an unknown version and a visitor without a wallet", async () => {
    expect((await post({ payload: '{"v":3}', version: 3 })).status).toBe(400);
    expect((await post({ payload: '{"v":2}', version: 2 }, "")).status).toBe(
      401,
    );
  });
});
