import { useCallback } from "react";

import { activeManager } from "@intuition-box/core/delegation/active-manager";
import { delegationTerms } from "@intuition-box/core/delegation/delegations";
import {
  loadManagerKey,
  promotePendingManagerKey,
} from "@intuition-box/core/delegation/manager-key-store";
import { forgetKeptManagerLink } from "@intuition-box/core/delegation/manager-link-store";
import {
  detectRecovery,
  addAgentSigner,
  listManagerKeys,
  planResign,
  prepareNewKey,
  recoverKey,
  removeLostKeys,
  removeOwnKey as removeOwnKeyFromManager,
  returnKeyGas,
  runResign,
  signerOf,
  type ListedKey,
  type RecoveryState,
} from "@intuition-box/core/delegation/manager-recovery";
import {
  prepareManagerPublication,
  type ManagerPublication,
} from "@intuition-box/core/delegation/publication";
import { listSignedByThroughManager } from "@intuition-box/core/delegation/published-delegations";
import { askPublisher } from "@intuition-box/core/delegation/publisher-client";
import { revokeManagerLink } from "@intuition-box/core/delegation/revocation";
import { useQuery } from "@tanstack/react-query";
import type { Address, Hex } from "viem";

import { hashDataToIPFS } from "@/intuition/ipfs-utils";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
} from "./use-delegation-env";

/**
 * The "Security" section of the voting account card (ADRs 0051, 0055, 0057,
 * 0060, 0070): the browser keys of the wallet's delegation account, "revoke
 * everything", and the recovery when this browser lost its key: the wallet
 * adds a new key (removing the keys the user picks) and the new key re-signs
 * the delegations the user ticks.
 */

/** A delegation or relay the lost key signed, as the recovery list shows it (ADR 0057). */
export type ResignCandidate = {
  hash: Hex;
  kind: "delegation" | "relay";
  /** The delegate's wallet. */
  delegate: Address;
  /** The one quest it is scoped to; null for the whole collection or unread terms (ADR 0031). */
  quest: Hex | null;
  cap: bigint | null;
  publishedAt: string;
  /** Published in the days just before the recovery: unticked, "check it" (ADR 0057). */
  recent: boolean;
  /** The delegation account no longer accepts its signature: the key that signed it was removed. */
  void: boolean;
  /** The key that signed it; removing that key voids it. Null when it cannot be told. */
  signer: Address | null;
  publication: ManagerPublication;
};

/** A browser key and the gas it holds; null when its balance could not be read. */
export type KeyWithGas = ListedKey & { gas: bigint | null };

export type SecurityView = {
  recovery: RecoveryState;
  /**
   * The delegation account's browser keys, this device's marked, each with its gas: a
   * key's gas only comes back from the browser that holds it, so the amount
   * says whether that is worth doing. Empty while the delegation account is not deployed.
   */
  keys: KeyWithGas[];
  /** A live manager link, or several: "revoke everything" has something to revoke. */
  revocable: boolean;
};

/** How far back a published delegation counts as recent (ADR 0057). */
const RECENT_MS = 3 * 24 * 3600 * 1000;

export type RecoveryInput = {
  /** The keys the user picked to remove (ADR 0055). */
  remove: Address[];
  /** The new key's gas, sent by the wallet first (ADR 0045). */
  float: bigint;
  /** The hashes the user ticked: only these are re-signed (ADR 0057). */
  resign: Hex[];
};

export type RecoveryStep = "float" | "replace" | "resign";
export type RecoveryProgress = (
  step: RecoveryStep,
  phase: "start" | "done",
) => void;

/** How "Remove this browser's key" ended (ADR 0083): removed, or removed with its gas kept on the key. */
export type OwnKeyOutcome =
  | { kind: "removed"; returned: { amount: bigint; hash: Hex } | null }
  | { kind: "gas-kept"; message: string };

export function useManagerSecurity() {
  const {
    wallet,
    client,
    deployment,
    scanFrom,
    keys,
    managerLinks,
    published,
    ready,
    send,
    walletSubmitter,
    keySubmitter,
    refresh,
  } = useDelegationEnv();

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, "security", wallet ?? null],
    queryFn: async (): Promise<SecurityView> => {
      if (!wallet || !client || deployment.kind !== "deployed")
        throw new Error("Connect a wallet first");
      const links = await managerLinks();
      const ctx = { config: deployment.config, client, keys, links };
      const [recovery, active, stored] = await Promise.all([
        detectRecovery(ctx, wallet),
        activeManager(ctx, wallet),
        loadManagerKey(DELEGATION_CHAIN_ID, wallet, keys),
      ]);
      const deployed =
        recovery.kind !== "not-set-up" &&
        recovery.kind !== "ambiguous-manager-link";
      const keyList = deployed
        ? await listManagerKeys(
            client,
            active.kind === "ambiguous"
              ? active.links[0].manager
              : active.manager,
            {
              thisDeviceKey: stored?.address,
              fromBlock: scanFrom ?? undefined,
            },
          )
        : [];
      const gas = await Promise.all(
        keyList.map((key) =>
          client.getBalance({ address: key.address }).catch(() => null),
        ),
      );
      return {
        recovery,
        keys: keyList.map((key, index) => ({ ...key, gas: gas[index] })),
        revocable: active.kind !== "default",
      };
    },
    enabled: !!wallet && !!client && deployment.kind === "deployed",
    ...DELEGATION_QUERY,
  });

  /**
   * "Revoke everything" (ADRs 0039, 0060): the voting account disables the
   * manager link, the wallet signing, then sending the operation. Every
   * delegation the wallet gave and every voice entrusted to it stop.
   */
  const revokeEverything = useCallback(async () => {
    const { wallet: owner, client: c, walletClient } = await ready();
    if (deployment.kind !== "deployed")
      throw new Error("Delegation is not available on this network");
    const active = await activeManager(
      { config: deployment.config, client: c, links: await managerLinks() },
      owner,
    );
    const links =
      active.kind === "linked"
        ? [active.link]
        : active.kind === "ambiguous"
          ? active.links.map((l) => l.link)
          : [];
    if (links.length === 0) throw new Error("No live manager link to revoke");
    for (const link of links) {
      const result = await revokeManagerLink(c, {
        chainId: DELEGATION_CHAIN_ID,
        link,
        wallet: walletClient,
        submitter: await walletSubmitter(),
      });
      if (!result.ok) throw new Error(`Revoking failed: ${result.message}`);
    }
    await forgetKeptManagerLink(DELEGATION_CHAIN_ID, owner, keys);
    await refresh();
  }, [ready, deployment, managerLinks, walletSubmitter, keys, refresh]);

  /**
   * The delegation account's live delegations a key change can void, for the user to tick
   * (ADR 0057), newest first: those it no longer accepts (`void`), and, from a
   * browser with no working key, those it still accepts, each with the key
   * that signed it: they need a new signature only if that key is removed in
   * the same form (ADR 0094). Expired and disabled ones are left out.
   */
  const resignCandidates = useCallback(async (): Promise<ResignCandidate[]> => {
    const recovery = query.data?.recovery;
    const kinds = ["no-key", "key-not-signer", "pending-key-signer", "healthy"];
    if (
      !wallet ||
      !client ||
      deployment.kind !== "deployed" ||
      !recovery ||
      !kinds.includes(recovery.kind) ||
      !("manager" in recovery)
    )
      return [];
    const reads = await published();
    if (reads.kind !== "found") return [];
    const now = Date.now();
    const own = (await listSignedByThroughManager(reads.ctx, wallet)).filter(
      ({ publication }) =>
        publication.delegation.delegator.toLowerCase() ===
        recovery.manager.address.toLowerCase(),
    );
    const plan = await planResign(
      { config: deployment.config, client },
      {
        manager: recovery.manager.address,
        signed: own.map((o) => o.publication.delegation),
      },
    );
    const voidNow = new Set(
      plan.replacements.map((r) => r.old.hash.toLowerCase()),
    );
    const stillValid = new Set(
      plan.skipped
        .filter((skip) => skip.reason === "still-valid")
        .map((skip) => skip.hash.toLowerCase()),
    );
    // with a working key, nothing more can be voided here: only what already is (ADR 0081)
    const listed = own.filter(({ publication }) => {
      const hash = publication.delegation.hash.toLowerCase();
      return (
        voidNow.has(hash) ||
        (recovery.kind !== "healthy" && stillValid.has(hash))
      );
    });
    const signers = await Promise.all(
      listed.map(({ publication }) =>
        signerOf(publication.delegation, DELEGATION_CHAIN_ID),
      ),
    );
    return listed.map(({ publication, publishedAt }, index) => {
      const terms = delegationTerms(publication.delegation, reads.ctx.config);
      return {
        hash: publication.delegation.hash,
        kind: publication.kind === "relay" ? "relay" : "delegation",
        delegate: publication.to,
        quest:
          terms &&
          terms.domainId.toLowerCase() !==
            reads.ctx.config.collectionId.toLowerCase()
            ? terms.domainId
            : null,
        cap: terms?.capPerQuest ?? null,
        publishedAt,
        recent: now - Date.parse(publishedAt) < RECENT_MS,
        void: voidNow.has(publication.delegation.hash.toLowerCase()),
        signer: signers[index],
        publication,
      };
    });
  }, [query.data, wallet, client, deployment, published]);

  /**
   * Re-signs the ticked candidates with this browser's key, same hash, no
   * popup (ADR 0051), and shares each by the publisher or, when it is
   * unavailable, by the wallet. Nothing ticked, nothing sent.
   */
  const resign = useCallback(
    async (
      candidates: ResignCandidate[],
      hashes: Hex[],
      onProgress?: RecoveryProgress,
    ) => {
      const ticked = candidates.filter((cand) =>
        hashes.some((h) => h.toLowerCase() === cand.hash.toLowerCase()),
      );
      if (ticked.length > 0) {
        const { wallet: owner, client: c } = await ready();
        if (deployment.kind !== "deployed")
          throw new Error("Delegation is not available on this network");
        onProgress?.("resign", "start");
        const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
        if (!key)
          throw new Error(
            "This browser has no key to re-sign with: reload the page",
          );
        const plan = await planResign(
          { config: deployment.config, client: c },
          {
            manager: ticked[0].publication.delegation.delegator,
            signed: ticked.map((t) => t.publication.delegation),
          },
        );
        const signed = await runResign(key, DELEGATION_CHAIN_ID, plan);
        for (const delegation of signed) {
          const source = ticked.find(
            (t) => t.hash.toLowerCase() === delegation.hash.toLowerCase(),
          );
          if (source) await publish({ ...source.publication, delegation }, c);
        }
        onProgress?.("resign", "done");
      }
      await refresh();

      /** The re-signed delegation, shared by the publisher or, when it is unavailable, by the wallet. */
      async function publish(
        publication: ManagerPublication,
        c: Parameters<typeof prepareManagerPublication>[0]["client"],
      ) {
        const asked =
          deployment.kind === "deployed" && deployment.publisher
            ? await askPublisher(publication)
            : ({ kind: "unavailable" } as const);
        if (asked.kind === "refused")
          throw new Error(
            `The Quest publisher refused a re-signed delegation: ${asked.message}`,
          );
        if (asked.kind === "published") return;
        const reads = await published();
        if (reads.kind !== "found")
          throw new Error(
            "Delegations cannot be published on this network yet",
          );
        const plan = await prepareManagerPublication({
          client: c,
          pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
          multivault: reads.ctx.config.multivault,
          predicateId: reads.ctx.predicateId,
          publication,
        });
        if (plan.kind === "pin-failed")
          throw new Error(
            `A re-signed delegation could not be pinned: ${plan.reason}`,
          );
        for (const call of plan.calls) await send(call);
      }
    },
    [ready, deployment, keys, send, published, refresh],
  );

  /**
   * The recovery (ADRs 0051, 0054, 0055, 0057): the wallet sends the new
   * key its gas (one popup) and signs the delegation account's operation that adds it and
   * removes the picked keys (one popup); the new key submits it, then re-signs
   * the ticked delegations, same hash, with no popup, and the publisher shares
   * them. A recovery interrupted after the key was added only promotes it.
   */
  const recover = useCallback(
    async (
      { remove, float, resign: resignHashes }: RecoveryInput,
      candidates: ResignCandidate[],
      onProgress?: RecoveryProgress,
    ) => {
      const { wallet: owner, client: c, walletClient } = await ready();
      if (deployment.kind !== "deployed")
        throw new Error("Delegation is not available on this network");
      const ctx = {
        config: deployment.config,
        client: c,
        keys,
        links: await managerLinks(),
      };
      const state = await detectRecovery(ctx, owner);
      if (state.kind === "pending-key-signer") {
        await promotePendingManagerKey(
          DELEGATION_CHAIN_ID,
          owner,
          state.key,
          keys,
        );
      } else {
        if (state.kind !== "no-key" && state.kind !== "key-not-signer")
          throw new Error("Nothing to recover");
        // a removed key still stored keeps gas: it goes back to the wallet before the new key takes its place (ADR 0085)
        const old =
          state.kind === "key-not-signer"
            ? await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys)
            : null;
        if (old) {
          try {
            await returnKeyGas({
              client: c,
              to: owner,
              submitter: keySubmitter(old),
            });
          } catch (error) {
            const cause =
              error instanceof Error ? error.message : String(error);
            throw new Error(
              `The removed key’s gas did not go back to your wallet (${cause}); nothing was changed, try again`,
            );
          }
        }
        const newKey = await prepareNewKey(DELEGATION_CHAIN_ID, owner, keys);
        onProgress?.("float", "start");
        if (float > 0n) await send({ to: newKey.address, value: float });
        onProgress?.("float", "done");
        onProgress?.("replace", "start");
        const result = await recoverKey({
          ctx,
          client: c,
          wallet: walletClient,
          state,
          newKey,
          remove,
          submitter: keySubmitter(newKey),
        });
        if (!result.ok)
          throw new Error(`Adding the new key failed: ${result.message}`);
        onProgress?.("replace", "done");
      }
      await resign(candidates, resignHashes, onProgress);
    },
    [ready, deployment, keys, managerLinks, send, keySubmitter, resign],
  );

  /**
   * "Declare lost" (ADR 0081): from a browser that keeps its key, the wallet
   * signs the delegation account's operation removing the picked keys (one popup) and this
   * browser's key submits it. What they signed is void from then on;
   * `resignCandidates` lists it and `resign` re-signs the ticked.
   */
  const declareLost = useCallback(
    async (remove: Address[]) => {
      const { wallet: owner, client: c, walletClient } = await ready();
      if (deployment.kind !== "deployed")
        throw new Error("Delegation is not available on this network");
      const state = await detectRecovery(
        {
          config: deployment.config,
          client: c,
          keys,
          links: await managerLinks(),
        },
        owner,
      );
      if (state.kind !== "healthy")
        throw new Error("This browser has no working key: recover it first");
      const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
      if (!key)
        throw new Error("This browser has no working key: recover it first");
      const result = await removeLostKeys({
        config: deployment.config,
        client: c,
        wallet: walletClient,
        state,
        remove,
        submitter: keySubmitter(key),
      });
      if (!result.ok)
        throw new Error(`Removing the key failed: ${result.message}`);
      await refresh();
    },
    [ready, deployment, keys, managerLinks, keySubmitter, refresh],
  );

  /**
   * "Add my agent as a signer" (ADR 0105): the wallet signs the delegation
   * account's `addSigner(agent)` (one popup) and this browser's key submits
   * it. The agent then signs delegations, relays and votes as a browser key
   * does. It is removed as a lost key is (`declareLost`).
   */
  const addAgent = useCallback(
    async (agent: Address) => {
      const { wallet: owner, client: c, walletClient } = await ready();
      if (deployment.kind !== "deployed")
        throw new Error("Delegation is not available on this network");
      const state = await detectRecovery(
        {
          config: deployment.config,
          client: c,
          keys,
          links: await managerLinks(),
        },
        owner,
      );
      const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
      if (state.kind !== "healthy" || !key)
        throw new Error("This browser has no working key: recover it first");
      const result = await addAgentSigner({
        config: deployment.config,
        client: c,
        wallet: walletClient,
        state,
        agent,
        submitter: keySubmitter(key),
      });
      if (!result.ok)
        throw new Error(`Adding your agent failed: ${result.message}`);
      await refresh();
    },
    [ready, deployment, keys, managerLinks, keySubmitter, refresh],
  );

  /**
   * "Remove this browser's key" (ADR 0083): the wallet signs the delegation account's
   * operation removing it, the key submits it, sends its gas back to the
   * wallet and is forgotten; this browser then shows the recovery.
   */
  const removeOwnKey = useCallback(async (): Promise<OwnKeyOutcome> => {
    const { wallet: owner, client: c, walletClient } = await ready();
    if (deployment.kind !== "deployed")
      throw new Error("Delegation is not available on this network");
    const state = await detectRecovery(
      {
        config: deployment.config,
        client: c,
        keys,
        links: await managerLinks(),
      },
      owner,
    );
    const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
    if (state.kind !== "healthy" || !key)
      throw new Error("This browser has no working key to remove");
    const result = await removeOwnKeyFromManager({
      config: deployment.config,
      client: c,
      wallet: walletClient,
      state,
      key,
      keys,
      submitter: keySubmitter(key),
    });
    await refresh();
    // the gas that did not go back follows a removal that landed: not a failure of the removal
    if (!result.ok && result.reason === "gas-not-returned")
      return { kind: "gas-kept", message: result.message };
    if (!result.ok)
      throw new Error(`Removing this browser’s key failed: ${result.message}`);
    return { kind: "removed", returned: result.returned };
  }, [ready, deployment, keys, managerLinks, keySubmitter, refresh]);

  return {
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    revokeEverything,
    resignCandidates,
    recover,
    declareLost,
    addAgent,
    resign,
    removeOwnKey,
  };
}

/** Whether the security read calls for a recovery of this browser's key (ADRs 0051, 0054). */
export const needsRecovery = (
  security: ReturnType<typeof useManagerSecurity>,
) => {
  const kind = security.data?.recovery.kind;
  return (
    kind === "no-key" ||
    kind === "key-not-signer" ||
    kind === "pending-key-signer"
  );
};
