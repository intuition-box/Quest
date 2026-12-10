import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { createDelegationClient } from "@intuition-box/core/delegation/rpc-client";
import {
  intuitionTestnet,
  INTUITION,
} from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  fakeClient,
  OTHER,
  OWNER,
  publishDelegation,
  publishRelay,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import {
  createPublicClient,
  decodeAbiParameters,
  decodeFunctionData,
  encodeFunctionResult,
  http,
  multicall3Abi,
  parseAbi,
  parseEther,
  recoverAddress,
  universalSignatureValidatorByteCode,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAccountSetup } from "@/delegation/use-account-setup";
import { useCarriedVoices } from "@/delegation/use-carried-voices";
import { useDelegationBudget } from "@/delegation/use-delegation-budget";
import { DELEGATION_KEY } from "@/delegation/use-delegation-env";
import { useManagerSecurity } from "@/delegation/use-manager-security";
import { useMyDelegations } from "@/delegation/use-my-delegations";
import { newQueryClient, wrapperFor } from "@/test/delegation-harness";

/**
 * How many RPC requests one profile page load sends (the testnet RPC answers
 * 429 past its limit): the page's delegation hooks, plus the header's
 * low-balance badge, over a real viem client whose fetch is counted and
 * answered from the harness's fake chain.
 */

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock(
  "wagmi/actions",
  async () => (await import("@/test/delegation-harness")).wagmiActionsMock,
);
vi.mock(
  "@/intuition/multivault",
  async () => (await import("@/test/delegation-harness")).multivaultMock,
);
vi.mock(
  "@intuition-box/core/intuition/graphql",
  async () => (await import("@/test/delegation-harness")).graphqlMock,
);
vi.mock(
  "@/intuition/indexer",
  async () => (await import("@/test/delegation-harness")).indexerMock,
);
vi.mock(
  "@/intuition/ipfs-utils",
  async () => (await import("@/test/delegation-harness")).ipfsMock,
);
vi.mock("@intuition-box/core/delegation/manager-key-store", async (actual) =>
  (await import("@/test/delegation-harness")).keyStoreMock(actual),
);
vi.mock("@intuition-box/core/delegation/rpc-client", async (original) => ({
  ...(await original<
    typeof import("@intuition-box/core/delegation/rpc-client")
  >()),
  delegationClient: () => rpc.client,
}));

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
const config = deployment.config;

const readAbi = parseAbi([
  "function calculateAtomId(bytes data) view returns (bytes32)",
  "function calculateTripleId(bytes32 subjectId, bytes32 predicateId, bytes32 objectId) view returns (bytes32)",
  "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
  "function disabledDelegations(bytes32 hash) view returns (bool)",
  "function isTermCreated(bytes32 id) view returns (bool)",
  "function isSigner(address signer) view returns (bool)",
  "function getSigners() view returns (address[])",
]);

type RpcCall = { id: number; method: string; params: unknown[] };

/** One `eth_call`, answered by the fake chain's `readContract`. */
async function call(to: Address, data: Hex): Promise<Hex> {
  if (to.toLowerCase() === "0xca11bde05977b3631167028862be2a173976ca11") {
    const decoded = decodeFunctionData({ abi: multicall3Abi, data });
    if (decoded.functionName === "getEthBalance") {
      const [address] = decoded.args as readonly [Address]; // getEthBalance's one argument
      return encodeFunctionResult({
        abi: multicall3Abi,
        functionName: "getEthBalance",
        result: await fakeClient.getBalance({ address }),
      });
    }
    const calls = decoded.args[0] as readonly {
      target: Address;
      callData: Hex;
    }[]; // aggregate3's call list
    const results = await Promise.all(
      calls.map(async (c) => ({
        success: true,
        returnData: await call(c.target, c.callData),
      })),
    );
    return encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: results,
    });
  }
  const { functionName, args } = decodeFunctionData({ abi: readAbi, data });
  const result = await fakeClient.readContract({
    address: to,
    abi: readAbi,
    functionName,
    args,
  } as never); // dispatched by name, as the fake answers
  return encodeFunctionResult({ abi: readAbi, functionName, result } as never); // the same function's result
}

/**
 * A deployless `eth_call` of viem's universal signature validator, as
 * `verifyTypedData` sends for the manager link's wallet signature: the
 * constructor arguments follow the bytecode. Valid for an EOA's ECDSA signature.
 */
async function validate(data: Hex): Promise<Hex> {
  if (!data.startsWith(universalSignatureValidatorByteCode))
    throw new Error("a deployless call this test does not answer");
  const args =
    `0x${data.slice(universalSignatureValidatorByteCode.length)}` as Hex; // the validator's ABI-encoded constructor arguments
  const [signer, hash, signature] = decodeAbiParameters(
    [{ type: "address" }, { type: "bytes32" }, { type: "bytes" }],
    args,
  );
  const valid =
    (await recoverAddress({ hash, signature })).toLowerCase() ===
    signer.toLowerCase();
  return valid ? "0x01" : "0x00";
}

const toHex = (n: bigint) => `0x${n.toString(16)}`;

async function answer({ id, method, params }: RpcCall) {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "eth_chainId":
      return ok(toHex(BigInt(CHAIN)));
    case "eth_getCode":
      return ok(
        (await fakeClient.getCode({ address: params[0] as Address })) ?? "0x",
      ); // eth_getCode's address
    case "eth_getBalance":
      return ok(
        toHex(await fakeClient.getBalance({ address: params[0] as Address })),
      ); // eth_getBalance's address
    case "eth_getLogs":
      return ok([]);
    case "eth_call": {
      const { to, data } = params[0] as { to?: Address; data: Hex }; // eth_call's request object
      return ok(to ? await call(to, data) : await validate(data));
    }
    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `no ${method}` },
      };
  }
}

const rpc: { client: PublicClient; posts: number; calls: number } = {
  client: fakeClient,
  posts: 0,
  calls: 0,
};

const fetchFn = async (_url: RequestInfo | URL, init?: RequestInit) => {
  rpc.posts++;
  const body: RpcCall | RpcCall[] = JSON.parse(init?.body as string); // the transport's JSON-RPC body
  const calls = Array.isArray(body) ? body : [body];
  rpc.calls += calls.length;
  const replies = await Promise.all(calls.map(answer));
  return new Response(
    JSON.stringify(Array.isArray(body) ? replies : replies[0]),
    { headers: { "content-type": "application/json" } },
  );
};

/** wagmi's default for the app's chains: `http()`, no batching, no multicall. */
const unbatched = () =>
  createPublicClient({
    chain: intuitionTestnet,
    transport: http("http://rpc.test", { fetchFn }),
  });

beforeEach(async () => {
  resetNet(OWNER.address);
  Object.assign(rpc, { posts: 0, calls: 0 });
  // OWNER gives two voices, carries OTHER's and passed it on; DELEGATE relayed OWNER's voice on
  const toDelegate = await publishDelegation(config, OWNER, DELEGATE.address, {
    cap: parseEther("2"),
  });
  await publishDelegation(config, OWNER, OTHER.address, {
    cap: parseEther("1"),
  });
  const carried = await publishDelegation(config, OTHER, OWNER.address, {
    cap: parseEther("3"),
  });
  await publishRelay(config, OWNER, carried, DELEGATE.address, {
    cap: parseEther("2"),
  });
  await publishRelay(config, DELEGATE, toDelegate, OTHER.address, {
    cap: parseEther("1"),
  });
});

/** The profile page's reads: its sections, and the header badge. */
function loadProfile() {
  const queryClient = newQueryClient();
  const page = renderHook(
    () => ({
      account: useAccountSetup(),
      security: useManagerSecurity(),
      given: useMyDelegations(),
      carried: useCarriedVoices(),
      budget: useDelegationBudget(),
    }),
    { wrapper: wrapperFor(queryClient) },
  );
  return { page, queryClient };
}

/** How long one profile load may take to settle, and each test with it. */
const SETTLE = { timeout: 10_000 };
vi.setConfig({ testTimeout: 30_000 });

const settled = async ({ page }: ReturnType<typeof loadProfile>) => {
  await waitFor(() => {
    expect(page.result.current.given.data?.kind).toBe("found");
    expect(page.result.current.carried.data?.kind).toBe("found");
    expect(page.result.current.account.status.kind).toBe("read");
    expect(page.result.current.security.data).toBeDefined();
    // The default second is too short when the whole suite runs at once.
  }, SETTLE);
};

describe("one profile load: fewer RPC requests (testnet RPC limits)", () => {
  it("sends far fewer HTTP requests over the batched delegation client than over an unbatched one", async () => {
    rpc.client = unbatched();
    const before = loadProfile();
    await settled(before);
    const unbatchedPosts = rpc.posts;
    before.page.unmount();

    Object.assign(rpc, { posts: 0, calls: 0 });
    rpc.client = createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
    const after = loadProfile();
    await settled(after);
    // HTTP requests, and the JSON-RPC calls inside them (unbatched: one each)
    expect({
      before: unbatchedPosts,
      after: { posts: rpc.posts, calls: rpc.calls },
    }).toMatchInlineSnapshot(`
      {
        "after": {
          "calls": 38,
          "posts": 17,
        },
        "before": 92,
      }
    `);
    expect(rpc.posts * 2).toBeLessThan(unbatchedPosts);
  });

  it("reads each delegation query once, retried at most once, kept 30 s, not refetched on focus", async () => {
    rpc.client = fakeClient;
    const load = loadProfile();
    await settled(load);
    const queries = load.queryClient
      .getQueryCache()
      .findAll({ queryKey: DELEGATION_KEY });
    const keys = queries.map((q) => JSON.stringify(q.queryKey));
    expect(new Set(keys).size).toBe(keys.length);
    for (const q of queries) {
      expect(q.options).toMatchObject({
        retry: 1,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      });
    }
    // the header badge and the page share the setup and the delegations queries
    expect(keys.filter((k) => k.includes('"account-setup"'))).toHaveLength(1);
    expect(keys.filter((k) => k.includes('"given"'))).toHaveLength(1);
  });
});
