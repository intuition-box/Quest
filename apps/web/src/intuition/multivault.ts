import { useCallback } from "react";

import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  stringToHex,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import {
  useAccount,
  usePublicClient,
  useSwitchChain,
  useWriteContract,
} from "wagmi";

/**
 * Intuition V2 MultiVault access for this app.
 *
 * Rules (intuition skill):
 *  - creation is batch-only; each assets[i] ≥ atom/triple cost; msg.value = Σ assets
 *  - deposit/redeem need curveId (read from getBondingCurveConfig) and a receiver (the user)
 *  - slippage bounds come from previewDeposit / previewRedeem, never zero
 *  - costs, curve and min deposit are read on-chain, never hard-coded
 */

const MV = { address: INTUITION.multivault, abi: multivaultV2Abi } as const;
const CHAIN_ID = INTUITION.chain.id;

export const DEFAULT_SLIPPAGE_BPS = 100n; // 1%

export type ProtocolConfig = {
  atomCost: bigint;
  tripleCost: bigint;
  curveId: bigint;
  minDeposit: bigint;
};

export type TripleInput = { subjectId: Hex; predicateId: Hex; objectId: Hex };

export async function readProtocolConfig(
  client: PublicClient,
): Promise<ProtocolConfig> {
  const [atomCost, tripleCost, curve, general] = await Promise.all([
    client.readContract({ ...MV, functionName: "getAtomCost" }),
    client.readContract({ ...MV, functionName: "getTripleCost" }),
    client.readContract({ ...MV, functionName: "getBondingCurveConfig" }),
    client.readContract({ ...MV, functionName: "getGeneralConfig" }),
  ]);
  return {
    atomCost,
    tripleCost,
    curveId: curve.defaultCurveId,
    minDeposit: general.minDeposit,
  };
}

const PROTOCOL_CONFIG_KEY = ["intuition", INTUITION.key, "protocol-config"];

/** Atom/triple cost, default curve and min deposit (cached for 10 min). */
export function useProtocolConfig() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  return useQuery({
    queryKey: PROTOCOL_CONFIG_KEY,
    queryFn: () => readProtocolConfig(client as PublicClient),
    enabled: !!client,
    staleTime: 10 * 60 * 1000,
  });
}

/** Default curve id as the string GraphQL `numeric` variables expect. */
export function useCurveId(): string {
  const { data } = useProtocolConfig();
  return (data?.curveId ?? 1n).toString();
}

const applySlippage = (amount: bigint, bps: bigint) =>
  (amount * (10_000n - bps)) / 10_000n;

export function useMultivault() {
  const client = usePublicClient({ chainId: CHAIN_ID }) as PublicClient;
  const queryClient = useQueryClient();
  const { address, chainId: walletChainId, connector } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync: rawWrite, isPending } = useWriteContract();

  /**
   * Make sure the wallet still authorizes this site for `address`. Wallets
   * answer 4100 ("method and/or account has not been authorized") when the
   * site lost its permission, the wallet locked, or its active account changed
   * while the app still shows the old one. Re-request access in that case.
   */
  const ensureAuthorized = useCallback(async () => {
    if (!connector || !address) return;
    const granted = await connector
      .getAccounts()
      .catch(() => [] as readonly Hex[]);
    if (granted.some((a) => a.toLowerCase() === address.toLowerCase())) return;
    const provider = (await connector.getProvider()) as {
      request: (args: { method: string }) => Promise<unknown>;
    };
    const accounts = (await provider.request({
      method: "eth_requestAccounts",
    })) as string[];
    if (!accounts.some((a) => a.toLowerCase() === address.toLowerCase())) {
      throw new Error(
        `Your wallet is on another account (${accounts[0]?.slice(0, 6)}…${accounts[0]?.slice(-4)}). ` +
          `Switch back to ${address.slice(0, 6)}…${address.slice(-4)} or reconnect.`,
      );
    }
  }, [connector, address]);

  type Eip1193 = {
    request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  };
  const providerOf = useCallback(
    async () =>
      connector ? ((await connector.getProvider()) as Eip1193) : null,
    [connector],
  );

  /**
   * Ask the wallet itself to use the Intuition chain, adding it if unknown.
   * Goes straight to the provider (not wagmi's cached chainId): MetaMask grants
   * networks per site, and a site may sit on 13579 without being *permitted*
   * on it, and then every tx fails with 4100. wallet_switchEthereumChain is a
   * no-op when already permitted, and prompts to allow the network otherwise.
   */
  const ensureChainPermitted = useCallback(async () => {
    const provider = await providerOf();
    if (!provider) return;
    const chainIdHex = `0x${CHAIN_ID.toString(16)}`;
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: chainIdHex }],
      });
    } catch (error) {
      const code = (error as { code?: number })?.code;
      const unknownChain = code === 4902 || code === -32603;
      if (!unknownChain) throw error;
      const c = INTUITION.chain;
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainIdHex,
            chainName: c.name,
            nativeCurrency: c.nativeCurrency,
            rpcUrls: c.rpcUrls.default.http,
            blockExplorerUrls: c.blockExplorers?.default
              ? [c.blockExplorers.default.url]
              : undefined,
          },
        ],
      });
    }
  }, [providerOf]);

  /** writeContract with one re-authorize + retry on wallet error 4100. */
  const writeContractAsync = useCallback(
    async (args: any): Promise<Hex> => {
      try {
        return await rawWrite(args);
      } catch (error) {
        const e = error as {
          code?: number;
          cause?: { code?: number };
          walk?: (fn: (e: unknown) => boolean) => unknown;
        };
        const unauthorized =
          e?.code === 4100 ||
          e?.cause?.code === 4100 ||
          !!e?.walk?.((x) => (x as { code?: number })?.code === 4100);
        if (!unauthorized) throw error;
        console.warn(
          "[multivault] wallet returned 4100, re-requesting permissions",
          error,
        );
        // Re-open the wallet's permission dialog (accounts + networks in MetaMask),
        // then make sure Intuition is both selected and permitted.
        const provider = await providerOf();
        await provider
          ?.request({
            method: "wallet_requestPermissions",
            params: [{ eth_accounts: {} }],
          })
          .catch((e) =>
            console.warn("[multivault] wallet_requestPermissions failed", e),
          );
        await ensureAuthorized();
        await ensureChainPermitted();
        try {
          return await rawWrite(args);
        } catch (retryError) {
          const r = retryError as {
            code?: number;
            walk?: (fn: (e: unknown) => boolean) => unknown;
          };
          if (
            r?.code === 4100 ||
            r?.walk?.((x) => (x as { code?: number })?.code === 4100)
          ) {
            throw new Error(
              `Your wallet hasn't authorized this site on ${INTUITION.chain.name} (chain ${CHAIN_ID}). ` +
                `In your wallet, open the connected-sites settings for this site, allow ${INTUITION.chain.name}, then retry.`,
            );
          }
          throw retryError;
        }
      }
    },
    [rawWrite, ensureAuthorized, ensureChainPermitted, providerOf],
  ) as unknown as typeof rawWrite; // keep wagmi's per-ABI typing at call sites

  const getConfig = useCallback(
    () =>
      queryClient.fetchQuery({
        queryKey: PROTOCOL_CONFIG_KEY,
        queryFn: () => readProtocolConfig(client),
        staleTime: 10 * 60 * 1000,
      }),
    [client, queryClient],
  );

  const requireAccount = useCallback(async () => {
    if (!address) throw new Error("Connect a wallet first");
    await ensureAuthorized();
    await ensureChainPermitted();
    if (walletChainId !== CHAIN_ID) {
      // keep wagmi's state in step (wallet is already on the chain by now)
      await switchChainAsync({ chainId: CHAIN_ID }).catch(() => {});
    }
    return address;
  }, [
    address,
    walletChainId,
    switchChainAsync,
    ensureAuthorized,
    ensureChainPermitted,
  ]);

  const wait = useCallback(
    async (hash: Hex): Promise<TransactionReceipt> => {
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error(`Transaction reverted: ${hash}`);
      }
      return receipt;
    },
    [client],
  );

  // ------------------------------------------------------------ reads

  /** bytes32 atom id for a URI (`ipfs://…` or `caip10:…`). */
  const atomIdFromUri = useCallback(
    (uri: string) =>
      client.readContract({
        ...MV,
        functionName: "calculateAtomId",
        args: [stringToHex(uri)],
      }),
    [client],
  );

  const tripleIdOf = useCallback(
    (t: TripleInput) =>
      client.readContract({
        ...MV,
        functionName: "calculateTripleId",
        args: [t.subjectId, t.predicateId, t.objectId],
      }),
    [client],
  );

  const termExists = useCallback(
    (termId: Hex) =>
      client.readContract({
        ...MV,
        functionName: "isTermCreated",
        args: [termId],
      }),
    [client],
  );

  const getShares = useCallback(
    async (termId: Hex, account?: Hex) => {
      const who = account ?? address;
      if (!who) return 0n;
      const { curveId } = await getConfig();
      return client.readContract({
        ...MV,
        functionName: "getShares",
        args: [who, termId, curveId],
      });
    },
    [client, address, getConfig],
  );

  const counterIdOf = useCallback(
    (tripleId: Hex) =>
      client.readContract({
        ...MV,
        functionName: "getCounterIdFromTripleId",
        args: [tripleId],
      }),
    [client],
  );

  // ------------------------------------------------------------ writes

  /**
   * Returns the atom id of every URI, creating the missing ones in ONE tx.
   * Result keeps the input order.
   */
  const ensureAtoms = useCallback(
    async (uris: string[]) => {
      const ids = await Promise.all(uris.map(atomIdFromUri));
      const exists = await Promise.all(ids.map(termExists));
      // de-duplicate URIs that map to the same missing atom
      const missing = new Map<Hex, string>();
      ids.forEach((id, i) => {
        if (!exists[i] && !missing.has(id)) missing.set(id, uris[i]);
      });
      let hash: Hex | undefined;
      if (missing.size > 0) {
        await requireAccount();
        const { atomCost } = await getConfig();
        const datas = [...missing.values()].map((u) => stringToHex(u));
        const assets = datas.map(() => atomCost);
        hash = await writeContractAsync({
          ...MV,
          chainId: CHAIN_ID,
          functionName: "createAtoms",
          args: [datas, assets],
          value: atomCost * BigInt(datas.length),
        });
        await wait(hash);
      }
      return { ids, created: [...missing.keys()], hash };
    },
    [
      atomIdFromUri,
      termExists,
      requireAccount,
      getConfig,
      writeContractAsync,
      wait,
    ],
  );

  /**
   * Returns the triple id of every (s, p, o), creating the missing ones in ONE tx.
   * All three terms of each triple must already exist.
   */
  /**
   * Creates the missing triples in one transaction. `stake` (wei, per new
   * triple) is paid on top of the creation fee and lands on the FOR side.
   * Existing triples are left untouched (deposit on them separately).
   */
  const ensureTriples = useCallback(
    async (triples: TripleInput[], opts: { stake?: bigint } = {}) => {
      const ids = await Promise.all(triples.map(tripleIdOf));
      const exists = await Promise.all(ids.map(termExists));
      const missing = new Map<Hex, TripleInput>();
      ids.forEach((id, i) => {
        if (!exists[i] && !missing.has(id)) missing.set(id, triples[i]);
      });
      let hash: Hex | undefined;
      if (missing.size > 0) {
        await requireAccount();
        const { tripleCost } = await getConfig();
        const list = [...missing.values()];
        hash = await writeContractAsync({
          ...MV,
          chainId: CHAIN_ID,
          functionName: "createTriples",
          args: [
            list.map((t) => t.subjectId),
            list.map((t) => t.predicateId),
            list.map((t) => t.objectId),
            list.map(() => tripleCost + (opts.stake ?? 0n)),
          ],
          value: (tripleCost + (opts.stake ?? 0n)) * BigInt(list.length),
        });
        await wait(hash);
      }
      return { ids, created: [...missing.keys()], hash };
    },
    [
      tripleIdOf,
      termExists,
      requireAccount,
      getConfig,
      writeContractAsync,
      wait,
    ],
  );

  /** Deposit `assets` (wei) into one term (triple, counter-triple or atom). */
  const deposit = useCallback(
    async (termId: Hex, assets: bigint, slippageBps = DEFAULT_SLIPPAGE_BPS) => {
      const receiver = await requireAccount();
      const { curveId, minDeposit } = await getConfig();
      if (assets < minDeposit) {
        throw new Error(`Minimum deposit is ${minDeposit} wei`);
      }
      const [shares] = await client.readContract({
        ...MV,
        functionName: "previewDeposit",
        args: [termId, curveId, assets],
      });
      const hash = await writeContractAsync({
        ...MV,
        chainId: CHAIN_ID,
        functionName: "deposit",
        args: [receiver, termId, curveId, applySlippage(shares, slippageBps)],
        value: assets,
      });
      return { hash, receipt: await wait(hash) };
    },
    [client, requireAccount, getConfig, writeContractAsync, wait],
  );

  /** Deposit into several terms in one tx. `msg.value = Σ assets`. */
  const depositBatch = useCallback(
    async (
      items: Array<{ termId: Hex; assets: bigint }>,
      slippageBps = DEFAULT_SLIPPAGE_BPS,
      /** progress: called once the wallet signed and the tx was broadcast */
      opts?: { onSubmitted?: (hash: Hex) => void },
    ) => {
      const list = items.filter((i) => i.assets > 0n);
      if (list.length === 0) throw new Error("Nothing to deposit");
      const receiver = await requireAccount();
      const { curveId, minDeposit } = await getConfig();
      const tooSmall = list.find((i) => i.assets < minDeposit);
      if (tooSmall) {
        throw new Error(`Each deposit must be at least ${minDeposit} wei`);
      }
      const previews = await Promise.all(
        list.map((i) =>
          client.readContract({
            ...MV,
            functionName: "previewDeposit",
            args: [i.termId, curveId, i.assets],
          }),
        ),
      );
      const hash = await writeContractAsync({
        ...MV,
        chainId: CHAIN_ID,
        functionName: "depositBatch",
        args: [
          receiver,
          list.map((i) => i.termId),
          list.map(() => curveId),
          list.map((i) => i.assets),
          previews.map(([shares]) => applySlippage(shares, slippageBps)),
        ],
        value: list.reduce<bigint>((acc, i) => acc + i.assets, 0n),
      });
      opts?.onSubmitted?.(hash);
      return { hash, receipt: await wait(hash) };
    },
    [client, requireAccount, getConfig, writeContractAsync, wait],
  );

  /** Redeem `shares` (or all of them) from a term back to the user. */
  const redeem = useCallback(
    async (
      termId: Hex,
      shares: bigint | "max",
      slippageBps = DEFAULT_SLIPPAGE_BPS,
    ) => {
      const receiver = await requireAccount();
      const { curveId } = await getConfig();
      const amount =
        shares === "max"
          ? await client.readContract({
              ...MV,
              functionName: "maxRedeem",
              args: [receiver, termId, curveId],
            })
          : shares;
      if (amount <= 0n) throw new Error("No shares to redeem");
      const [assetsAfterFees] = await client.readContract({
        ...MV,
        functionName: "previewRedeem",
        args: [termId, curveId, amount],
      });
      const hash = await writeContractAsync({
        ...MV,
        chainId: CHAIN_ID,
        functionName: "redeem",
        args: [
          receiver,
          termId,
          curveId,
          amount,
          applySlippage(assetsAfterFees, slippageBps),
        ],
      });
      return { hash, receipt: await wait(hash) };
    },
    [client, requireAccount, getConfig, writeContractAsync, wait],
  );

  /**
   * Redeem from several terms in one tx. `shares: 'max'` = the whole position
   * (read on-chain via maxRedeem); explicit amounts are capped at maxRedeem.
   */
  const redeemBatch = useCallback(
    async (
      items: Array<{ termId: Hex; shares: bigint | "max" }>,
      slippageBps = DEFAULT_SLIPPAGE_BPS,
      /** progress: called once the wallet signed and the tx was broadcast */
      opts?: { onSubmitted?: (hash: Hex) => void },
    ) => {
      const receiver = await requireAccount();
      const { curveId } = await getConfig();
      const resolved = (
        await Promise.all(
          items.map(async (i) => {
            const max = await client.readContract({
              ...MV,
              functionName: "maxRedeem",
              args: [receiver, i.termId, curveId],
            });
            const shares =
              i.shares === "max" || i.shares > max ? max : i.shares;
            return { termId: i.termId, shares };
          }),
        )
      ).filter((i) => i.shares > 0n);
      if (resolved.length === 0) throw new Error("No shares to redeem");
      const previews = await Promise.all(
        resolved.map((i) =>
          client.readContract({
            ...MV,
            functionName: "previewRedeem",
            args: [i.termId, curveId, i.shares],
          }),
        ),
      );
      const hash = await writeContractAsync({
        ...MV,
        chainId: CHAIN_ID,
        functionName: "redeemBatch",
        args: [
          receiver,
          resolved.map((i) => i.termId),
          resolved.map(() => curveId),
          resolved.map((i) => i.shares),
          previews.map(([assets]) => applySlippage(assets, slippageBps)),
        ],
      });
      opts?.onSubmitted?.(hash);
      return { hash, receipt: await wait(hash) };
    },
    [client, requireAccount, getConfig, writeContractAsync, wait],
  );

  return {
    isPending,
    // re-authorizes and switches the wallet to the Intuition chain (scheduling, lib/quest/ontology.ts)
    requireAccount,
    redeemBatch,
    getConfig,
    atomIdFromUri,
    tripleIdOf,
    counterIdOf,
    termExists,
    getShares,
    ensureAtoms,
    ensureTriples,
    deposit,
    depositBatch,
    redeem,
  };
}
