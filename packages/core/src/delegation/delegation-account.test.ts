// @vitest-environment node
import {
  concat,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getContractAddress,
  keccak256,
  parseAbi,
  sliceHex,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";

import {
  addSignerCallData,
  buildDeployManagerCall,
  deriveDelegationAccount,
  managerSalt,
  multiSigDeleGatorAbi,
  readManagerState,
  removeSignerCallData,
  replaceSignerCallData,
} from "./delegation-account";
import { FRAMEWORK } from "./framework";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
const KEY: Address = "0x5555555555555555555555555555555555555555";
const OTHER_KEY: Address = "0x6666666666666666666666666666666666666666";
const DA: Address = "0x7777777777777777777777777777777777777777";

/**
 * DAs the stress test deployed on 13579 under the ADR 0036 salts; `eth_getCode`
 * shows the ERC1967Proxy at both, 2026-12-08.
 */
const PINNED = [
  {
    wallet: "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
    version: 1,
    address: "0x9FC89E5804E90d7441150485919A6001657fA9d4",
  },
  {
    wallet: "0x0b1754E829c428aA90b29a6aAf1f5E1E444Cd827",
    version: 2,
    address: "0x46235a2Fe2c8c3E4414aDBDe0d5Cf161c624f76f",
  },
] as const;

const simpleFactoryAbi = parseAbi([
  "function deploy(bytes _bytecode, bytes32 _salt) returns (address)",
]);

/** Length of the SDK's ERC1967Proxy creation code, before its constructor arguments. */
const PROXY_CREATION_CODE_BYTES = 1008;

describe("managerSalt", () => {
  it('is keccak256 of "quest.delegation-manager.v<n>" (ADR 0036)', () => {
    expect(managerSalt(1)).toBe(
      keccak256(stringToHex("quest.delegation-manager.v1")),
    );
    expect(managerSalt(7)).toBe(
      keccak256(stringToHex("quest.delegation-manager.v7")),
    );
  });

  it.each([0, -1, 1.5, Number.NaN])(
    "refuses version %s: versions are integers from 1",
    (version) => {
      expect(() => managerSalt(version)).toThrow(/version/);
    },
  );
});

describe("deriveDelegationAccount", () => {
  it.each(PINNED)(
    "gives $wallet v$version the address deployed on 13579",
    async ({ wallet, version, address }) => {
      const dm = await deriveDelegationAccount(CHAIN, wallet, version);
      expect(dm.address).toBe(address);
      expect(dm.wallet).toBe(wallet);
      expect(dm.version).toBe(version);
      expect(dm.salt).toBe(managerSalt(version));
    },
  );

  it("defaults to v1, the DA anyone can delegate to before its owner onboards", async () => {
    const dm = await deriveDelegationAccount(CHAIN, PINNED[0].wallet);
    expect(dm.version).toBe(1);
    expect(dm.address).toBe(PINNED[0].address);
  });

  it("moves each new version to a new address", async () => {
    const v1 = await deriveDelegationAccount(CHAIN, PINNED[0].wallet, 1);
    const v2 = await deriveDelegationAccount(CHAIN, PINNED[0].wallet, 2);
    expect(v2.address).not.toBe(v1.address);
  });

  it("is the same address on mainnet 1155: the framework is CREATE2-deployed", async () => {
    const dm = await deriveDelegationAccount(1155, PINNED[0].wallet, 1);
    expect(dm.address).toBe(PINNED[0].address);
  });

  it("refuses version 0", async () => {
    await expect(
      deriveDelegationAccount(CHAIN, PINNED[0].wallet, 0),
    ).rejects.toThrow(/version/);
  });

  it("builds the reference init code: ERC1967Proxy to MultiSigDeleGatorImpl, initialize([wallet], 1)", async () => {
    const { wallet } = PINNED[0];
    const dm = await deriveDelegationAccount(CHAIN, wallet, 1);
    // The voting account's init code starts with the same proxy creation code.
    const va = await deriveVotingAccount(CHAIN, wallet);
    const vaInitCode = decodeFunctionData({
      abi: simpleFactoryAbi,
      data: va.factoryData,
    }).args[0];
    const expected = concat([
      sliceHex(vaInitCode, 0, PROXY_CREATION_CODE_BYTES),
      encodeAbiParameters(
        [{ type: "address" }, { type: "bytes" }],
        [
          FRAMEWORK.multiSigDeleGatorImpl,
          encodeFunctionData({
            abi: multiSigDeleGatorAbi,
            functionName: "initialize",
            args: [[wallet], 1n],
          }),
        ],
      ),
    ]);
    expect(dm.initCode).toBe(expected);
    expect(
      getContractAddress({
        opcode: "CREATE2",
        from: FRAMEWORK.simpleFactory,
        salt: dm.salt,
        bytecodeHash: keccak256(dm.initCode),
      }),
    ).toBe(dm.address);
  });
});

describe("buildDeployManagerCall", () => {
  it("is SimpleFactory.deploy(initCode, salt), sent by the wallet", async () => {
    const dm = await deriveDelegationAccount(CHAIN, PINNED[1].wallet, 2);
    const call = buildDeployManagerCall(dm);
    expect(call.to).toBe(FRAMEWORK.simpleFactory);
    expect(call.value).toBe(0n);
    const decoded = decodeFunctionData({
      abi: simpleFactoryAbi,
      data: call.data,
    });
    expect(decoded.functionName).toBe("deploy");
    expect(decoded.args).toEqual([dm.initCode, dm.salt]);
  });
});

describe("signer calldata (the DA user operation calls itself, onlyEntryPointOrSelf)", () => {
  it("adds a signer", () => {
    const decoded = decodeFunctionData({
      abi: multiSigDeleGatorAbi,
      data: addSignerCallData(KEY),
    });
    expect(decoded.functionName).toBe("addSigner");
    expect(decoded.args).toEqual([KEY]);
  });

  it("removes a signer", () => {
    const decoded = decodeFunctionData({
      abi: multiSigDeleGatorAbi,
      data: removeSignerCallData(KEY),
    });
    expect(decoded.functionName).toBe("removeSigner");
    expect(decoded.args).toEqual([KEY]);
  });

  it("replaces a signer, old first", () => {
    const decoded = decodeFunctionData({
      abi: multiSigDeleGatorAbi,
      data: replaceSignerCallData(KEY, OTHER_KEY),
    });
    expect(decoded.functionName).toBe("replaceSigner");
    expect(decoded.args).toEqual([KEY, OTHER_KEY]);
  });

  it("uses the v1.3.0 selectors", () => {
    expect(addSignerCallData(KEY).slice(0, 10)).toBe("0xeb12d61e"); // addSigner(address)
    expect(removeSignerCallData(KEY).slice(0, 10)).toBe("0x0e316ab7"); // removeSigner(address)
    expect(replaceSignerCallData(KEY, OTHER_KEY).slice(0, 10)).toBe(
      "0xe3d9109f",
    ); // replaceSigner(address,address)
  });
});

describe("readManagerState", () => {
  const WALLET = PINNED[0].wallet;

  function mockClient(code: Hex | undefined, signers: readonly Address[]) {
    return {
      getCode: vi.fn<() => Promise<Hex | undefined>>(async () => code),
      readContract: vi.fn<
        (call: { args: readonly [Address] }) => Promise<boolean>
      >(async ({ args }) =>
        signers.some((s) => s.toLowerCase() === args[0].toLowerCase()),
      ),
    };
  }

  it("reports an undeployed DA without reading its signers", async () => {
    const client = mockClient(undefined, []);
    const state = await readManagerState(client as unknown as PublicClient, {
      dm: DA,
      wallet: WALLET,
      key: KEY,
    }); // only getCode and readContract are reached
    expect(state).toEqual({
      deployed: false,
      walletIsSigner: false,
      keyIsSigner: false,
    });
    expect(client.readContract).not.toHaveBeenCalled();
  });

  it("reads isSigner for the wallet and the key on a deployed DA", async () => {
    const client = mockClient("0x6080", [WALLET, KEY]);
    const state = await readManagerState(client as unknown as PublicClient, {
      dm: DA,
      wallet: WALLET,
      key: KEY,
    }); // only getCode and readContract are reached
    expect(state).toEqual({
      deployed: true,
      walletIsSigner: true,
      keyIsSigner: true,
    });
    expect(client.getCode).toHaveBeenCalledWith({ address: DA });
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: DA,
        functionName: "isSigner",
        args: [KEY],
      }),
    );
  });

  it("shows a wallet a stolen key removed", async () => {
    const client = mockClient("0x6080", [KEY]);
    const state = await readManagerState(client as unknown as PublicClient, {
      dm: DA,
      wallet: WALLET,
      key: KEY,
    }); // only getCode and readContract are reached
    expect(state).toEqual({
      deployed: true,
      walletIsSigner: false,
      keyIsSigner: true,
    });
  });

  it("reports no key signer when no key is given, with one read", async () => {
    const client = mockClient("0x6080", [WALLET]);
    const state = await readManagerState(client as unknown as PublicClient, {
      dm: DA,
      wallet: WALLET,
    }); // only getCode and readContract are reached
    expect(state).toEqual({
      deployed: true,
      walletIsSigner: true,
      keyIsSigner: false,
    });
    expect(client.readContract).toHaveBeenCalledTimes(1);
  });
});
