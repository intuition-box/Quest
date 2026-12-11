// @vitest-environment node
import {
  decodeAbiParameters,
  decodeFunctionData,
  hexToBytes,
  keccak256,
  numberToHex,
  stringToHex,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";

import {
  buildAddKeyUserOp,
  createBrowserKey,
  hybridKeyAbi,
  signHashWithKey,
} from "./browser-key";

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const decode = (sig: Hex) =>
  decodeAbiParameters(
    [{ type: "bytes32" }, { type: "uint256" }, { type: "uint256" }],
    sig,
  );

describe("the browser key (ADR 0028)", () => {
  it("is a non-extractable P-256 key with its public point", async () => {
    const key = await createBrowserKey();
    expect(key.privateKey.extractable).toBe(false);
    expect(key.keyId).toMatch(/^quest-browser-[0-9a-f]{16}$/);
    expect(key.x > 0n && key.y > 0n).toBe(true);
    await expect(
      globalThis.crypto.subtle.exportKey("pkcs8", key.privateKey),
    ).rejects.toThrow("not extractable");
  });

  it("signs as the HybridDeleGator reads it: keccak(keyId), r, s with s ≤ n/2, over sha256(hash)", async () => {
    const key = await createBrowserKey();
    const pub = await globalThis.crypto.subtle.importKey(
      "raw",
      new Uint8Array(
        hexToBytes(
          `0x04${numberToHex(key.x, { size: 32 }).slice(2)}${numberToHex(key.y, { size: 32 }).slice(2)}`,
        ),
      ),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    // enough signatures that some come out with a high s before normalization
    for (let i = 0; i < 24; i++) {
      const hash = keccak256(toHex(`message ${i}`));
      const sig = await signHashWithKey(key, hash);
      expect(hexToBytes(sig).length).toBe(96);
      const [keyIdHash, r, s] = decode(sig);
      expect(keyIdHash).toBe(keccak256(stringToHex(key.keyId)));
      expect(s <= N / 2n).toBe(true);
      // (r, s) and (r, n − s) both verify: WebCrypto hashes the 32 bytes with SHA-256, as the contract does
      const raw = new Uint8Array(
        hexToBytes(
          `${numberToHex(r, { size: 32 })}${numberToHex(s, { size: 32 }).slice(2)}`,
        ),
      );
      expect(
        await globalThis.crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          pub,
          raw,
          new Uint8Array(hexToBytes(hash)),
        ),
      ).toBe(true);
    }
  });

  it("registers the key by a user operation that calls addKey on the account itself", async () => {
    const key = await createBrowserKey();
    const votingAccount: Address = "0x00000000000000000000000000000000000000aa";
    const client = { readContract: async () => 7n }; // the EntryPoint nonce
    const op = await buildAddKeyUserOp(client as never, {
      chainId: 13579,
      votingAccount,
      key,
    });
    expect(op).toMatchObject({
      sender: votingAccount,
      nonce: 7n,
      signature: "0x",
    });
    expect(
      decodeFunctionData({ abi: hybridKeyAbi, data: op.callData }),
    ).toEqual({ functionName: "addKey", args: [key.keyId, key.x, key.y] });
  });
});
