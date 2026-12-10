import { describe, expect, it } from "vitest";
// @vitest-environment node
import { serialize } from "wagmi";

import { readWalletState } from "./wallet-state.server";

const ACCOUNT = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";

/** A request carrying `cookie` as its Cookie header. */
const requestWith = (cookie?: string) =>
  new Request("http://quest.test/app", {
    headers: cookie === undefined ? {} : { Cookie: cookie },
  });

/** The cookie as wagmi writes it: its serialized store, with the Map marked. */
const storeCookie = (state: unknown) =>
  `wagmi.store=${serialize({ state, version: 2 })}`;

const CONNECTED = {
  chainId: 13579,
  connections: new Map([
    [
      "uid-1",
      {
        accounts: [ACCOUNT],
        chainId: 13579,
        connector: {
          id: "injected",
          name: "Browser",
          type: "injected",
          uid: "uid-1",
        },
      },
    ],
  ]),
  current: "uid-1",
};

describe("readWalletState", () => {
  it("reads the wallet wagmi saved in its cookie", () => {
    const state = readWalletState(
      requestWith(
        `theme=dark; ${storeCookie(CONNECTED)}; bp-wallet=${ACCOUNT}`,
      ),
    );
    expect(state?.current).toBe("uid-1");
    expect(state?.connections.get("uid-1")?.accounts).toEqual([ACCOUNT]);
  });

  it("reads no wallet when there is no cookie", () => {
    expect(readWalletState(requestWith())).toBeUndefined();
    expect(readWalletState(requestWith("theme=dark"))).toBeUndefined();
  });

  it("reads a cookie it cannot trust as no wallet, instead of failing the page", () => {
    const valid = storeCookie(CONNECTED);
    for (const cookie of [
      "wagmi.store=x",
      valid.slice(0, valid.length - 12),
      storeCookie({ ...CONNECTED, connections: [] }),
      storeCookie({ ...CONNECTED, chainId: "13579" }),
      storeCookie({
        ...CONNECTED,
        connections: new Map([
          ["uid-1", { accounts: [], chainId: 13579, connector: {} }],
        ]),
      }),
    ]) {
      expect(readWalletState(requestWith(cookie)), cookie).toBeUndefined();
    }
  });
});
