// @vitest-environment node
import { assert, describe, expect, it } from "vitest";

import { requireUserWallet } from "./auth.server";
import { WALLET_COOKIE } from "./wallet-cookie";

const WALLET = "0x00000000000000000000000000000000000000a1";

/**
 * A client navigation to the profile: React Router fetches the page's data at
 * its `.data` URL, and gives the loader the page's own URL beside it.
 */
const navigation = (cookie?: string) => ({
  request: new Request("http://localhost/app/profile.data?tab=keys", {
    headers: cookie ? { Cookie: cookie } : {},
  }),
  url: new URL("http://localhost/app/profile?tab=keys"),
});

/** What a call throws: a loader's redirect is a Response, not an Error. */
const thrownBy = (call: () => unknown): unknown => {
  try {
    call();
  } catch (thrown) {
    return thrown;
  }
  throw new Error("Nothing was thrown");
};

describe("requireUserWallet", () => {
  it("gives the wallet the cookie holds", () => {
    expect(requireUserWallet(navigation(`${WALLET_COOKIE}=${WALLET}`))).toBe(
      WALLET,
    );
  });

  it("sends a visitor with no wallet to the login page, to come back to the page and not to its data", () => {
    const response = thrownBy(() => requireUserWallet(navigation()));

    assert(response instanceof Response, "a redirect");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/login?redirectTo=%2Fapp%2Fprofile%3Ftab%3Dkeys",
    );
  });
});
