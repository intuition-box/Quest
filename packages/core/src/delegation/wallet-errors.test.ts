// @vitest-environment node
import { BaseError } from "viem";
import { describe, expect, it } from "vitest";

import { walletFailure } from "./wallet-errors";

const CHAIN = { id: 13579, name: "Intuition Testnet" };

/** An error shaped like a provider rejection: `code` on the error or its cause. */
const withCode = (code: number, nested = false) =>
  nested
    ? new BaseError("request failed", {
        cause: Object.assign(new Error("rpc"), { code }),
      })
    : Object.assign(new Error("rpc"), { code });

const named = (name: string) => Object.assign(new Error("mismatch"), { name });

describe("walletFailure", () => {
  it("names a site not authorized on the chain (4100), as the rest of the app does", () => {
    const expected =
      "Your wallet hasn't authorized this site on Intuition Testnet (chain 13579). " +
      "In your wallet, open the connected-sites settings for this site, allow Intuition Testnet, then retry.";
    expect(walletFailure(withCode(4100), CHAIN)).toBe(expected);
    expect(walletFailure(withCode(4100, true), CHAIN)).toBe(expected);
  });

  it("names a wallet on another network by its real cause", () => {
    const expected =
      "Your wallet is on another network. Switch it to Intuition Testnet (chain 13579), then retry.";
    expect(walletFailure(named("ConnectorChainMismatchError"), CHAIN)).toBe(
      expected,
    );
    expect(walletFailure(named("ChainMismatchError"), CHAIN)).toBe(expected);
    expect(
      walletFailure(
        new BaseError("send failed", { cause: named("ChainMismatchError") }),
        CHAIN,
      ),
    ).toBe(expected);
  });

  it("leaves every other error to its own message", () => {
    expect(
      walletFailure(new Error("User rejected the request."), CHAIN),
    ).toBeNull();
    expect(walletFailure(withCode(4001), CHAIN)).toBeNull();
    expect(walletFailure("oops", CHAIN)).toBeNull();
  });
});
