import { renderHook, waitFor } from "@testing-library/react";
import type { Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentAccountHook } from "./use-agent-account";
import { useAgentHandoff } from "./use-agent-handoff";

const WALLET = "0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A" as Address;
const RETURN = "http://127.0.0.1:53124/0123456789abcdef0123456789abcdef";
const SETUP = "quest-agent-setup.v1.abc";
const LINK = "quest-agent-link.v1.xyz";

const addSetup = vi.fn<(code: string) => Promise<void>>(async () => {});
const request = vi.fn<typeof fetch>();

/** The agent hook as the hand-over reads it. */
const agent = (kept: { setupCode?: string; linkCode?: string } = {}) =>
  ({
    read: {
      setupCode: kept.setupCode ?? null,
      linkCode: kept.linkCode ?? null,
    },
    addSetup,
  }) as unknown as AgentAccountHook;

const arrive = (hash: string) =>
  window.history.replaceState(null, "", `/app/profile?tab=accounts${hash}`);

beforeEach(() => {
  addSetup.mockClear();
  request.mockReset();
  vi.stubGlobal("fetch", request);
  window.sessionStorage.clear();
  arrive("");
});
afterEach(() => vi.unstubAllGlobals());

describe("useAgentHandoff: the agent hands its setup over and gets the limits back (ADR 0104)", () => {
  it("takes the setup from the address and leaves no code in it", async () => {
    arrive(`#agent-setup=${SETUP}&return=${encodeURIComponent(RETURN)}`);
    const { result } = renderHook(() => useAgentHandoff(agent(), WALLET));
    await waitFor(() => expect(addSetup).toHaveBeenCalledWith(SETUP));
    expect(result.current.arrived).toBe(true);
    // the agent waits; nothing is sent before limits are signed
    expect(result.current.delivery).toBe("waiting");
    expect(request).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?tab=accounts");
  });

  it("sends the limits once they are signed, once", async () => {
    arrive(`#agent-setup=${SETUP}&return=${encodeURIComponent(RETURN)}`);
    request.mockResolvedValue(new Response('{"status":"ok"}'));
    const { result, rerender } = renderHook(
      ({ hook }) => useAgentHandoff(hook, WALLET),
      { initialProps: { hook: agent({ setupCode: SETUP }) } },
    );
    // the setup the profile already keeps is not added again
    await waitFor(() => expect(result.current.delivery).toBe("waiting"));
    expect(addSetup).not.toHaveBeenCalled();

    rerender({ hook: agent({ setupCode: SETUP, linkCode: LINK }) });
    await waitFor(() => expect(result.current.delivery).toBe("sent"));
    rerender({ hook: agent({ setupCode: SETUP, linkCode: LINK }) });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toBe(RETURN);
    expect(request.mock.calls[0]?.[1]?.body).toBe(LINK);
  });

  it("says why the limits did not arrive, and sends them again when asked", async () => {
    arrive(`#agent-setup=${SETUP}&return=${encodeURIComponent(RETURN)}`);
    request.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() =>
      useAgentHandoff(agent({ setupCode: SETUP, linkCode: LINK }), WALLET),
    );
    await waitFor(() => expect(result.current.delivery).toBe("failed"));
    expect(result.current.failure).toContain("did not answer");
    expect(result.current.pageUrl).toBe(`${RETURN}?link=${LINK}`);

    request.mockResolvedValue(new Response('{"status":"ok"}'));
    result.current.retry();
    await waitFor(() => expect(result.current.delivery).toBe("sent"));
  });

  it("shows why a setup was refused", async () => {
    addSetup.mockRejectedValueOnce(
      new Error("This setup is for another wallet."),
    );
    arrive(`#agent-setup=${SETUP}`);
    const { result } = renderHook(() => useAgentHandoff(agent(), WALLET));
    await waitFor(() =>
      expect(result.current.problem).toBe("This setup is for another wallet."),
    );
    expect(result.current.delivery).toBe("none");
  });

  it("sends nothing when no agent asked, or when it asked from elsewhere", async () => {
    const quiet = renderHook(() =>
      useAgentHandoff(agent({ setupCode: SETUP, linkCode: LINK }), WALLET),
    );
    expect(quiet.result.current.delivery).toBe("none");
    quiet.unmount();

    arrive(
      `#agent-setup=${SETUP}&return=${encodeURIComponent("https://example.com/take")}`,
    );
    const { result } = renderHook(() =>
      useAgentHandoff(agent({ setupCode: SETUP, linkCode: LINK }), WALLET),
    );
    await waitFor(() => expect(result.current.arrived).toBe(true));
    expect(result.current.delivery).toBe("none");
    expect(request).not.toHaveBeenCalled();
  });
});
