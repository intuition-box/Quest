// @vitest-environment node
import { describe, expect, it } from "vitest";

import { FRAMEWORK, votingEnvironment } from "./framework";

/**
 * Delegation Framework v1.3.0 canonical addresses, pinned in the project's
 * CLAUDE.md and checked with `cast code` on 13579 and 1155 (ADR 0012).
 */
const CANONICAL = {
  delegationManager: "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3",
  hybridDeleGatorImpl: "0x48dBe696A4D990079e039489bA2053B36E8FFEC4",
  /** The delegation manager's implementation; code on 13579 and 1155 (`cast codesize`, 2026-12-08). */
  multiSigDeleGatorImpl: "0x56a9EdB16a0105eb5a4C54f4C062e2868844f3A7",
  simpleFactory: "0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c",
  entryPoint: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
  /** `cast code` on 13579 and 1155 shows the v1.3.0 TimestampEnforcer, 2026-12-06. */
  timestamp: "0x1046bb45C8d673d4ea75321280DB34899413c069",
};

describe("framework", () => {
  it("uses the canonical v1.3.0 addresses", () => {
    expect(FRAMEWORK.delegationManager).toBe(CANONICAL.delegationManager);
    expect(FRAMEWORK.hybridDeleGatorImpl).toBe(CANONICAL.hybridDeleGatorImpl);
    expect(FRAMEWORK.multiSigDeleGatorImpl).toBe(
      CANONICAL.multiSigDeleGatorImpl,
    );
    expect(FRAMEWORK.simpleFactory).toBe(CANONICAL.simpleFactory);
    expect(FRAMEWORK.entryPoint).toBe(CANONICAL.entryPoint);
  });

  it("names the TimestampEnforcer an expiry uses at its canonical address (ADR 0012)", () => {
    expect(FRAMEWORK.enforcers.timestamp).toBe(CANONICAL.timestamp);
  });

  it.each([13579, 1155])(
    "serves the v1.3.0 environment on Intuition chain %i",
    (chainId) => {
      const env = votingEnvironment(chainId);
      expect(env.DelegationManager).toBe(CANONICAL.delegationManager);
      expect(env.SimpleFactory).toBe(CANONICAL.simpleFactory);
      expect(env.implementations.HybridDeleGatorImpl).toBe(
        CANONICAL.hybridDeleGatorImpl,
      );
      expect(env.implementations.MultiSigDeleGatorImpl).toBe(
        CANONICAL.multiSigDeleGatorImpl,
      );
    },
  );

  it("refuses a chain the framework was not verified on", () => {
    expect(() => votingEnvironment(10)).toThrow(/not verified/);
  });
});
