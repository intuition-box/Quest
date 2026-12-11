// @vitest-environment node
import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  concat,
  hashDomain,
  hashTypedData,
  hexToBytes,
  isAddressEqual,
  keccak256,
  recoverAddress,
  type Address,
} from "viem";
import { describe, expect, it } from "vitest";

import { FRAMEWORK } from "./framework";
import {
  createManagerKey,
  keyAccount,
  signDelegationWithKey,
} from "./manager-key";
import { delegationTypedData } from "./signing";

const delegation: Delegation = {
  delegate: "0x00000000000000000000000000000000000000d2" as Address,
  delegator: "0x00000000000000000000000000000000000000d1" as Address,
  authority:
    "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
  caveats: [
    {
      enforcer: "0x00000000000000000000000000000000000000e1",
      terms: "0x1234",
      args: "0x",
    },
  ],
  salt: "0x2a",
  signature: "0x",
};

describe("the delegation account key (ADR 0032)", () => {
  it("is a fresh secp256k1 key whose address is its own", () => {
    const a = createManagerKey();
    const b = createManagerKey();
    expect(a.privateKey).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a.privateKey).not.toBe(b.privateKey);
    expect(isAddressEqual(keyAccount(a).address, a.address)).toBe(true);
  });

  it("signs a delegation with a raw 65-byte ECDSA signature that recovers to the key over the EIP-712 digest", async () => {
    const key = createManagerKey();
    for (const chainId of [13579, 1155]) {
      const signed = await signDelegationWithKey(key, delegation, chainId);
      expect(hexToBytes(signed.signature).length).toBe(65);
      const digest = hashTypedData(delegationTypedData(delegation, chainId));
      expect(
        isAddressEqual(
          await recoverAddress({ hash: digest, signature: signed.signature }),
          key.address,
        ),
      ).toBe(true);
      expect(signed.hash).toBe(getDelegationHashOffchain(delegation));
      expect({ ...signed, signature: "0x", hash: undefined }).toEqual({
        ...delegation,
        hash: undefined,
      });
    }
  });

  it("signs the digest the DelegationManager checks: 0x1901, its domain, the delegation's hash", async () => {
    const key = createManagerKey();
    const chainId = 13579;
    const domain = hashDomain({
      domain: {
        name: "DelegationManager",
        version: "1",
        chainId: BigInt(chainId),
        verifyingContract: FRAMEWORK.delegationManager,
      },
      types: {
        EIP712Domain: [
          { name: "name", type: "string" },
          { name: "version", type: "string" },
          { name: "chainId", type: "uint256" },
          { name: "verifyingContract", type: "address" },
        ],
      },
    });
    const digest = keccak256(
      concat(["0x1901", domain, getDelegationHashOffchain(delegation)]),
    );
    const signed = await signDelegationWithKey(key, delegation, chainId);
    expect(
      isAddressEqual(
        await recoverAddress({ hash: digest, signature: signed.signature }),
        key.address,
      ),
    ).toBe(true);
  });

  it("signs on the chain it is given: a signature for 13579 does not recover on 1155", async () => {
    const key = createManagerKey();
    const signed = await signDelegationWithKey(key, delegation, 13579);
    const other = hashTypedData(delegationTypedData(delegation, 1155));
    expect(
      isAddressEqual(
        await recoverAddress({ hash: other, signature: signed.signature }),
        key.address,
      ),
    ).toBe(false);
  });
});
