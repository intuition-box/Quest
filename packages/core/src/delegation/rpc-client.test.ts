// @vitest-environment node
import {
  decodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";

import { intuitionTestnet } from "../intuition/network";
import { createDelegationClient, MULTICALL3 } from "./rpc-client";

const disabledAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);
const MANAGER: Address = "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3";
const ENTRY_POINT: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

type RpcCall = { id: number; method: string; params: unknown[] };

/** An RPC endpoint that counts the HTTP requests it receives and the JSON-RPC calls inside them. */
function countingEndpoint() {
  const seen = { posts: 0, calls: [] as string[] };
  const answer = ({ id, method, params }: RpcCall) => {
    seen.calls.push(method);
    if (method === "eth_chainId")
      return { jsonrpc: "2.0", id, result: "0x350b" };
    if (method === "eth_getCode") return { jsonrpc: "2.0", id, result: "0x" };
    if (method === "eth_getBalance")
      return { jsonrpc: "2.0", id, result: "0x1" };
    if (method === "eth_call") {
      const { data } = params[0] as { to: Hex; data: Hex }; // eth_call's first parameter
      const { args } = decodeFunctionData({ abi: multicall3Abi, data });
      const calls = args[0] as readonly unknown[]; // aggregate3's call list
      const results = calls.map(() => ({
        success: true,
        returnData: encodeFunctionResult({
          abi: disabledAbi,
          functionName: "disabledDelegations",
          result: false,
        }),
      }));
      return {
        jsonrpc: "2.0",
        id,
        result: encodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          result: results,
        }),
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `no ${method}` },
    };
  };
  const fetchFn = async (_url: RequestInfo | URL, init?: RequestInit) => {
    seen.posts++;
    const body: RpcCall | RpcCall[] = JSON.parse(init?.body as string); // the transport's JSON-RPC body
    const reply = Array.isArray(body) ? body.map(answer) : answer(body);
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json" },
    });
  };
  return { seen, fetchFn };
}

describe("createDelegationClient: one batched client for every delegation read (fewer RPC requests)", () => {
  it("folds concurrent contract reads into one Multicall3 call in one HTTP request", async () => {
    const { seen, fetchFn } = countingEndpoint();
    const client = createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
    const hashes = Array.from(
      { length: 12 },
      (_, i) => `0x${(i + 1).toString(16).padStart(64, "0")}` as Hex,
    ); // 64 hex digits: a bytes32
    const disabled = await Promise.all(
      hashes.map((hash) =>
        client.readContract({
          address: MANAGER,
          abi: disabledAbi,
          functionName: "disabledDelegations",
          args: [hash],
        }),
      ),
    );
    expect(disabled).toEqual(hashes.map(() => false));
    expect(seen).toEqual({ posts: 1, calls: ["eth_call"] });
  });

  it("sends concurrent plain requests as one JSON-RPC batch, and folds balances into Multicall3", async () => {
    const { seen, fetchFn } = countingEndpoint();
    const client = createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
    await Promise.all([
      ...[MANAGER, MULTICALL3, ENTRY_POINT].map((address) =>
        client.getCode({ address }),
      ),
      client.getBalance({ address: MANAGER }),
      client.getBalance({ address: MULTICALL3 }),
    ]);
    // three codes in one batch; both balances in one getEthBalance multicall, sent once its batch closes
    expect(seen).toEqual({
      posts: 2,
      calls: ["eth_getCode", "eth_getCode", "eth_getCode", "eth_call"],
    });
  });
});
