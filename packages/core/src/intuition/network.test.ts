// @vitest-environment node
import { describe, expect, it } from "vitest";

import { INTUITION_NETWORKS } from "./network";

/** Plan step 1: the app runs on the indexed Intuition vaults, which support approvals (ADR 0012). */
describe("Intuition networks", () => {
  it("keeps testnet on the indexed MultiVault", () => {
    expect(INTUITION_NETWORKS.testnet.multivault).toBe(
      "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
    );
    expect(INTUITION_NETWORKS.testnet.chain.id).toBe(13579);
  });

  it("keeps mainnet on its v1.1.0 MultiVault", () => {
    expect(INTUITION_NETWORKS.mainnet.multivault).toBe(
      "0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e",
    );
    expect(INTUITION_NETWORKS.mainnet.chain.id).toBe(1155);
  });
});
