import { describe, expect, it, vi } from "vitest";

import {
  handoffPageUrl,
  isLocalReturn,
  readHandoff,
  sendLinkCode,
} from "./agent-handoff";

const RETURN = "http://127.0.0.1:53124/0123456789abcdef0123456789abcdef";

describe("the hand-over from the agent (ADR 0104)", () => {
  it("reads the setup code and the return address from the fragment", () => {
    expect(
      readHandoff(
        `#agent-setup=quest-agent-setup.v1.abc&return=${encodeURIComponent(RETURN)}`,
      ),
    ).toEqual({ setupCode: "quest-agent-setup.v1.abc", returnUrl: RETURN });
    // a setup alone still arrives: the limits then go by hand
    expect(readHandoff("#agent-setup=quest-agent-setup.v1.abc")).toEqual({
      setupCode: "quest-agent-setup.v1.abc",
      returnUrl: null,
    });
    expect(readHandoff("#voices-title")).toBeNull();
    expect(readHandoff("")).toBeNull();
  });

  it("only ever returns to this computer", () => {
    expect(isLocalReturn(RETURN)).toBe(true);
    expect(isLocalReturn("http://localhost:4000/abc")).toBe(true);
    for (const url of [
      "https://example.com/abc",
      "http://example.com:4000/abc",
      "http://127.0.0.1.example.com:4000/abc",
      "http://user@127.0.0.1:4000/abc",
      "http://127.0.0.1/abc",
      "http://127.0.0.1:4000/",
      "http://127.0.0.1:4000/abc?next=https://example.com",
      "javascript:alert(1)",
      "not a url",
    ])
      expect(isLocalReturn(url), url).toBe(false);
    // an address elsewhere is dropped, the setup is kept
    expect(
      readHandoff(
        `#agent-setup=code&return=${encodeURIComponent("https://example.com/x")}`,
      ),
    ).toEqual({ setupCode: "code", returnUrl: null });
  });

  it("sends the link code as text and reads the agent's answer", async () => {
    const request = vi.fn<typeof fetch>(
      async () => new Response('{"status":"ok"}', { status: 200 }),
    );
    expect(
      await sendLinkCode(RETURN, "quest-agent-link.v1.x", request),
    ).toEqual({ ok: true });
    expect(request).toHaveBeenCalledWith(RETURN, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "quest-agent-link.v1.x",
    });
  });

  it("says why the agent refused, or that it did not answer", async () => {
    const refused = async () =>
      new Response('{"status":"error","reason":"The link expired."}', {
        status: 422,
      });
    expect(await sendLinkCode(RETURN, "x", refused)).toEqual({
      ok: false,
      reason: "The link expired.",
    });
    const silent = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await sendLinkCode(RETURN, "x", silent)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("did not answer"),
    });
    // never sent elsewhere, whatever was kept
    const request = vi.fn<typeof fetch>();
    expect(
      await sendLinkCode("https://example.com/x", "x", request),
    ).toMatchObject({ ok: false });
    expect(request).not.toHaveBeenCalled();
  });

  it("has a page to open when the request is blocked", () => {
    expect(handoffPageUrl(RETURN, "a.b-c_d")).toBe(`${RETURN}?link=a.b-c_d`);
  });
});
