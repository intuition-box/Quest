import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  creditedRedeemer,
  deriveManagers,
  MANAGER_VERSIONS,
  walletOfManager,
} from "./manager-attribution";

// DAs deployed on 13579, pinned by delegation-account.test.ts (ADR 0036)
const W1: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const W1_DM_V1: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const W2: Address = "0x0b1754E829c428aA90b29a6aAf1f5E1E444Cd827";
const W2_DM_V2: Address = "0x46235a2Fe2c8c3E4414aDBDe0d5Cf161c624f76f";
const STRANGER_DM = getAddress(`0x${"5e".repeat(20)}`);

describe('manager attribution (plan "Reading and attribution", ADR 0044)', () => {
  it("derives the DAs v1..MANAGER_VERSIONS of each candidate wallet", async () => {
    const managers = await deriveManagers(13579, [W1, W2]);
    expect(MANAGER_VERSIONS).toBe(5);
    expect(managers).toHaveLength(2 * MANAGER_VERSIONS);
    expect(managers).toContainEqual({ wallet: W1, manager: W1_DM_V1 });
    expect(managers).toContainEqual({ wallet: W2, manager: W2_DM_V2 });
  });

  it("maps a DA v1 and a DA v2 to their wallets, whatever the case of the address", async () => {
    const managers = await deriveManagers(13579, [W1, W2]);
    expect(walletOfManager(managers, W1_DM_V1)).toBe(W1);
    expect(
      walletOfManager(
        managers,
        W2_DM_V2.toLowerCase() as Address /* the same address, lowercase */,
      ),
    ).toBe(W2);
  });

  it("keeps an unknown DA as its own address", async () => {
    const managers = await deriveManagers(13579, [W1, W2]);
    expect(walletOfManager(managers, STRANGER_DM)).toBeUndefined();
    expect(creditedRedeemer(managers, STRANGER_DM)).toBe(STRANGER_DM);
    expect(creditedRedeemer(managers, W2_DM_V2)).toBe(W2);
  });
});
