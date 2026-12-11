import { useCallback } from "react";

import { activeManager } from "@intuition-box/core/delegation/active-manager";
import {
  liveRelaysThroughManager,
  type CarriedVoice,
  type SignedRelay,
} from "@intuition-box/core/delegation/carried-voices";
import { findCycle } from "@intuition-box/core/delegation/cycles";
import {
  planDelegateChanges,
  type CurrentDelegation,
  type DelegateRow,
} from "@intuition-box/core/delegation/delegate-split";
import {
  buildDelegation,
  buildRelay,
  delegationTerms,
} from "@intuition-box/core/delegation/delegations";
import {
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "@intuition-box/core/delegation/manager-key";
import { loadManagerKey } from "@intuition-box/core/delegation/manager-key-store";
import type { DelegateLink } from "@intuition-box/core/delegation/manager-link";
import {
  prepareManagerPublication,
  type ManagerPublication,
} from "@intuition-box/core/delegation/publication";
import {
  delegationEdgesThroughManager,
  listPublishedThroughManager,
  type ManagerPublishedDelegation,
  type PublishedContext,
} from "@intuition-box/core/delegation/published-delegations";
import {
  askPublisher,
  askUnpublish,
} from "@intuition-box/core/delegation/publisher-client";
import {
  currentShares,
  planRelayChanges,
  planSave,
  skippedLine,
  type RelayChanges,
  type RelayToSign,
} from "@intuition-box/core/delegation/relay-plan";
import {
  DISABLE_CALL_GAS,
  revokeDelegation,
} from "@intuition-box/core/delegation/revocation";
import { adoptSigned } from "@intuition-box/core/delegation/save-resume";
import type {
  SaveProgress,
  SaveProgressEvent,
  SaveStepId,
  TxPart,
} from "@intuition-box/core/delegation/save-steps";
import type { SignedDelegation } from "@intuition-box/core/delegation/signing";
import {
  floatCovers,
  PRE_VERIFICATION_GAS,
  VERIFICATION_GAS,
} from "@intuition-box/core/delegation/user-operation";
import type { Delegation } from "@metamask/smart-accounts-kit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatEther,
  isAddressEqual,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { refreshAfterTx } from "@/intuition/indexer";
import { hashDataToIPFS } from "@/intuition/ipfs-utils";

import { carriedVoicesQuery } from "./use-carried-voices";
import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
  type TxProgress,
} from "./use-delegation-env";

/** Progress of the step being run. */
type StepReport = (event: SaveProgressEvent) => void;

const reporter = (
  onProgress: SaveProgress | undefined,
  id: SaveStepId,
): StepReport | undefined => onProgress && ((event) => onProgress(id, event));

/** One wallet transaction of a step: its popup, then its broadcast. */
const txProgress = (
  report: StepReport | undefined,
  part: TxPart,
): TxProgress => ({
  prompt: () => report?.({ phase: "transaction", part }),
  submitted: (hash) => report?.({ phase: "confirming", part, hash }),
});

/** The gas one revocation's user operation can burn, paid by the key's float. */
const REVOCATION_GAS =
  DISABLE_CALL_GAS + VERIFICATION_GAS + PRE_VERIFICATION_GAS;

/**
 * The delegations the connected wallet gives through its delegation account
 * (spec/plan/profile.md, spec/plan/delegation-account.md "Chains", ADRs 0015,
 * 0047): read from what it published on the graph (payload version 2), each
 * verified on chain, revoked ones left out; under each, the relays its
 * delegate published. Saving the edited delegates revokes the removed or
 * changed ones, then signs and publishes each new one; and passes on every
 * voice the wallet carries, one relay per delegate at the same split (ADR
 * 0017). This browser's key signs every delegation and relay and sends every
 * revocation as the DA's user operation, no popup; only publishing may ask
 * the wallet, when the Quest publisher is unavailable (ADR 0027).
 */

/** A relay of a given voice, one line under its delegate: "relayed to C, quest 5, cap 2". */
export type RelayLine = {
  hash: Hex;
  carrier: Address;
  delegate: Address;
  domainId: Hex;
  cap: bigint;
};

export type GivenDelegation = CurrentDelegation & {
  delegation: SignedDelegation;
  relays: RelayLine[];
  /** Its published claim: the Quest publisher withdraws from it once revoked (ADR 0027). */
  tripleId: Hex;
};

/** What a save still has to do after it stopped: the counts of each kind of step. */
export type SaveLeft = {
  revoke: number;
  sign: number;
  revokeRelays: number;
  signRelays: number;
};

/**
 * How a save ended (PR #21 review, finding 5). A save that stopped after some
 * steps landed re-reads the chain and says how many landed, what is left, and
 * the rows to save again: those rows plan only the steps left.
 */
export type SaveOutcome =
  | { kind: "saved" }
  | {
      kind: "interrupted";
      message: string;
      done: number;
      left: SaveLeft;
      rows: DelegateRow[];
    };

/** What the steps of one save have sent and finished so far. */
type SaveRun = { hashes: Hex[]; done: number };

export type MyDelegations =
  | { kind: "predicate-missing"; label: string }
  | {
      kind: "found";
      /** The wallet these delegations are read for: the editor starts over when it changes. */
      wallet: Address;
      delegations: GivenDelegation[];
      totalPerQuest: bigint;
      /** The relays the wallet signed, live: how it passed on the voices it carries. */
      relays: SignedRelay[];
      /** The voices the wallet carries, to pass on. */
      voices: CarriedVoice[];
    };

/** Relay levels read under a delegate; the chain verification allows 8 links in all. */
const RELAY_DEPTH = 3;

/** The live relays of `parent`, published by `carrier` (its delegate's wallet), and theirs below them. */
async function relaysOf(
  ctx: PublishedContext,
  carrier: Address,
  parent: SignedDelegation,
  depth: number,
): Promise<RelayLine[]> {
  if (depth >= RELAY_DEPTH) return [];
  const published = await listPublishedThroughManager(ctx, carrier);
  const children = published.flatMap((p) =>
    p.usable &&
    p.kind === "relay" &&
    p.chain[1].hash.toLowerCase() === parent.hash.toLowerCase()
      ? [p]
      : [],
  );
  const lines = await Promise.all(
    children.map(async (p) => {
      const relay = p.chain[0];
      const terms = delegationTerms(relay, ctx.config);
      if (!terms) return [];
      const line: RelayLine = {
        hash: relay.hash,
        carrier,
        delegate: p.delegate,
        domainId: terms.domainId,
        cap: terms.capPerQuest,
      };
      return [line, ...(await relaysOf(ctx, p.delegate, relay, depth + 1))];
    }),
  );
  return lines.flat();
}

/** The wallet's live delegations, each a voice of its own handed to a delegate's wallet, with the relays below it. */
async function readGiven(
  ctx: PublishedContext,
  wallet: Address,
  published: ManagerPublishedDelegation[],
): Promise<GivenDelegation[]> {
  const seen = new Set<string>();
  const given: GivenDelegation[] = [];
  for (const p of published) {
    // a revoked one fails verification: not usable
    if (!p.usable || p.kind !== "delegation" || !isAddressEqual(p.from, wallet))
      continue;
    const delegation = p.chain[0];
    const terms = delegationTerms(delegation, ctx.config);
    if (!terms || seen.has(delegation.hash.toLowerCase())) continue;
    seen.add(delegation.hash.toLowerCase());
    given.push({
      hash: delegation.hash,
      delegate: p.delegate,
      domainId: terms.domainId,
      cap: terms.capPerQuest,
      delegation,
      tripleId: p.tripleId,
      relays: await relaysOf(ctx, p.delegate, delegation, 0),
    });
  }
  return given;
}

/** The wallet's side of every write: its live manager link and DA, and this browser's key. */
type ManagerSide = {
  owner: Address;
  client: PublicClient;
  link: SignedDelegation;
  manager: Address;
  key: ManagerKey;
};

export function useMyDelegations() {
  const {
    wallet,
    client,
    deployment,
    published,
    keys,
    managerLinks,
    ready,
    send,
    keySubmitter,
    refresh,
  } = useDelegationEnv();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, "given", wallet ?? null],
    queryFn: async (): Promise<MyDelegations> => {
      if (!wallet) throw new Error("Connect a wallet first");
      const reads = await published();
      if (reads.kind === "predicate-missing") return reads;
      // the carried voices come from "Voices I carry"'s own query: one read for both sections
      const [mine, carried] = await Promise.all([
        listPublishedThroughManager(reads.ctx, wallet),
        queryClient.fetchQuery(
          carriedVoicesQuery({ wallet, client, published }),
        ),
      ]);
      const voices = carried.kind === "found" ? carried.voices : [];
      const delegations = await readGiven(reads.ctx, wallet, mine);
      return {
        kind: "found",
        wallet,
        delegations,
        totalPerQuest: delegations.reduce((sum, d) => sum + d.cap, 0n),
        relays: liveRelaysThroughManager(mine, wallet, reads.ctx.config),
        voices,
      };
    },
    enabled: !!wallet && !!client && deployment.kind === "deployed",
    ...DELEGATION_QUERY,
  });
  const { refetch } = query;

  /** The wallet's live manager link and this browser's key: every write needs both (ADR 0036). */
  const managerSide = useCallback(async (): Promise<ManagerSide> => {
    const { wallet: owner, client: c } = await ready();
    if (deployment.kind !== "deployed")
      throw new Error("Delegation is not available on this network");
    const active = await activeManager(
      { config: deployment.config, client: c, links: await managerLinks() },
      owner,
    );
    if (active.kind === "ambiguous") {
      throw new Error(
        "Two live manager links name your wallet: revoke everything on your voting account, then set up again.",
      );
    }
    if (active.kind === "default")
      throw new Error(
        "Set up and fund your voting account before you sign a delegation.",
      );
    const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
    if (!key)
      throw new Error(
        "This browser can’t sign for you yet: add it on your Browser account card.",
      );
    return {
      owner,
      client: c,
      link: active.link,
      manager: active.manager.address,
      key,
    };
  }, [ready, deployment, managerLinks, keys]);

  /** The DA a voice to `delegate` names, and its live manager link's hash; none while it has not onboarded (ADR 0039). */
  const delegateSide = useCallback(
    async (
      side: ManagerSide,
      delegate: Address,
    ): Promise<{ manager: Address; delegateLink: DelegateLink | null }> => {
      if (deployment.kind !== "deployed")
        throw new Error("Delegation is not available on this network");
      const active = await activeManager(
        {
          config: deployment.config,
          client: side.client,
          links: await managerLinks(),
        },
        delegate,
      );
      if (active.kind === "ambiguous")
        throw new Error(
          `${delegate} has two live manager links: they must settle them before you delegate to them.`,
        );
      return {
        manager: active.manager.address,
        delegateLink: active.kind === "linked" ? active.delegateLink : null,
      };
    },
    [deployment, managerLinks],
  );

  /** Refuses before anything is sent when the key cannot pay `revocations` user operations. */
  const requireFloat = useCallback(
    async (side: ManagerSide, revocations: number) => {
      if (revocations === 0) return;
      const float = await floatCovers(side.client, {
        key: side.key.address,
        gas: REVOCATION_GAS * BigInt(revocations),
      });
      if (!float.ok) {
        throw new Error(
          `Browser key low on gas: it holds ${formatEther(float.have)}, revoking needs ${formatEther(float.need)}. Top it up on your voting account card.`,
        );
      }
    },
    [],
  );

  /** The DA disables one delegation or relay it signed: the key signs and sends the user operation, no popup. */
  const revokeOne = useCallback(
    async (
      side: ManagerSide,
      delegation: Delegation,
      report?: StepReport,
    ): Promise<Hex> => {
      report?.({ phase: "signature", by: "browser" });
      const result = await revokeDelegation(side.client, {
        chainId: DELEGATION_CHAIN_ID,
        manager: side.manager,
        delegation,
        key: keyAccount(side.key),
        submitter: keySubmitter(side.key),
      });
      if (!result.ok) throw new Error(`Revoking failed: ${result.message}`);
      report?.({ phase: "confirming", part: "handle-ops", hash: result.hash });
      return result.hash;
    },
    [keySubmitter],
  );

  const revoke = useCallback(
    async (given: GivenDelegation) => {
      const side = await managerSide();
      await requireFloat(side, 1);
      await revokeOne(side, given.delegation);
      askUnpublish([given.tripleId]);
      await refresh();
    },
    [managerSide, requireFloat, revokeOne, refresh],
  );

  /** The predicate's context, or a refusal naming why nothing can be published. */
  const publishable = useCallback(async () => {
    const reads = await published();
    if (reads.kind === "predicate-missing") {
      throw new Error(
        `No “${reads.label}” predicate on this network: delegations cannot be published yet.`,
      );
    }
    return reads.ctx;
  }, [published]);

  /**
   * The key signs one delegation or relay (no popup), then it is published
   * with the version-2 payload: by the Quest publisher when there is one (ADR
   * 0027), else by the wallet, which pins it and sends the transactions.
   * Returns the transactions' hashes.
   */
  const signAndPublish = useCallback(
    async (
      ctx: PublishedContext,
      side: ManagerSide,
      {
        kind,
        to,
        unsigned,
      }: { kind: "delegation" | "relay"; to: Address; unsigned: Delegation },
      report?: StepReport,
    ): Promise<Hex[]> => {
      report?.({ phase: "signature", by: "browser" });
      const signed = await signDelegationWithKey(
        side.key,
        unsigned,
        DELEGATION_CHAIN_ID,
      );
      const publication: ManagerPublication = {
        chainId: DELEGATION_CHAIN_ID,
        kind,
        from: side.owner,
        to,
        delegation: signed,
      };
      if (ctx.publisher) {
        report?.({ phase: "publisher" });
        const answer = await askPublisher(publication);
        if (answer.kind === "refused")
          throw new Error(
            `The ${kind} to ${to} is signed but the Quest publisher refused it: ${answer.message}`,
          );
        if (answer.kind === "published") {
          // the publisher's position on an existing claim shows on the claim's line
          report?.({
            phase: "publish-plan",
            atoms: answer.atoms,
            triple:
              answer.triple ||
              answer.transactions.some((t) => t.part === "stake"),
          });
          for (const t of answer.transactions)
            report?.({
              phase: "confirming",
              part: t.part === "atoms" ? "atoms" : "triple",
              hash: t.hash,
            });
          return answer.transactions.map((t) => t.hash);
        }
        report?.({
          phase: "self-publish",
          reason: "The Quest publisher is unavailable: your wallet shares it.",
        });
      }
      report?.({ phase: "pin" });
      const plan = await prepareManagerPublication({
        client: side.client,
        pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
        multivault: ctx.config.multivault,
        predicateId: ctx.predicateId,
        publication,
      });
      if (plan.kind === "pin-failed")
        throw new Error(
          `The ${kind} to ${to} is signed but could not be published: ${plan.reason}`,
        );
      const atoms = plan.parts.find((p) => p.kind === "atoms");
      report?.({
        phase: "publish-plan",
        atoms: atoms?.kind === "atoms" ? atoms.atoms : null,
        triple: plan.parts.some((p) => p.kind === "triple"),
      });
      const hashes: Hex[] = [];
      for (const [i, call] of plan.calls.entries()) {
        hashes.push(
          (
            await send(
              call,
              txProgress(
                report,
                plan.parts[i].kind === "atoms" ? "atoms" : "triple",
              ),
            )
          ).hash,
        );
      }
      return hashes;
    },
    [send],
  );

  /**
   * Revokes the wallet's changed relays, then signs and publishes the new
   * ones, each standing on the voice it passes on; the key does every
   * revocation and signature (step 5).
   */
  const applyRelays = useCallback(
    async (
      ctx: PublishedContext,
      side: ManagerSide,
      voices: CarriedVoice[],
      revoke: SignedRelay[],
      sign: RelayToSign[],
      onProgress?: SaveProgress,
      saveRun: SaveRun = { hashes: [], done: 0 },
    ): Promise<Hex[]> => {
      const { hashes } = saveRun;
      for (const [i, { relay, tripleId }] of revoke.entries()) {
        const report = reporter(onProgress, `revoke-relay:${i}`);
        hashes.push(await revokeOne(side, relay, report));
        askUnpublish([tripleId]);
        saveRun.done += 1;
        report?.({ phase: "done" });
      }
      for (const [i, { parent, delegate, domainId, cap }] of sign.entries()) {
        const report = reporter(onProgress, `relay:${i}`);
        const voice = voices.find(
          (v) => v.hash.toLowerCase() === parent.toLowerCase(),
        );
        if (!voice)
          throw new Error(
            `The voice ${parent} is no longer carried: reload the page.`,
          );
        const next = await delegateSide(side, delegate);
        const unsigned = buildRelay({
          config: ctx.config,
          parent: voice.leaf,
          carrierManager: side.manager,
          nextManager: next.manager,
          delegateLink: next.delegateLink,
          domainId,
          capPerQuest: cap,
        });
        hashes.push(
          ...(await signAndPublish(
            ctx,
            side,
            { kind: "relay", to: delegate, unsigned },
            report,
          )),
        );
        saveRun.done += 1;
        report?.({ phase: "done" });
      }
      return hashes;
    },
    [revokeOne, delegateSide, signAndPublish],
  );

  /**
   * After a save stopped midway: waits for the indexer to see what landed,
   * reads the delegations again, and plans the same edit against them.
   */
  const interrupted = useCallback(
    async ({
      total,
      rows,
      before,
      message,
      saveRun,
    }: {
      total: bigint;
      rows: DelegateRow[];
      before: Hex[];
      message: string;
      saveRun: SaveRun;
    }): Promise<SaveOutcome> => {
      await refreshAfterTx(queryClient, saveRun.hashes);
      await refresh();
      const { data } = await refetch();
      if (data?.kind !== "found")
        throw new Error(
          `${message}. Your delegations could not be read again: reload the page.`,
        );
      const adopted = adoptSigned({
        total,
        rows,
        before,
        current: data.delegations,
      });
      const plan = planSave({
        total,
        rows: adopted,
        current: data.delegations,
        voices: data.voices,
        relays: data.relays,
      });
      if (plan.kind === "invalid")
        throw new Error(`${message}. ${plan.reason}`);
      const left = {
        revoke: plan.revoke.length,
        sign: plan.sign.length,
        revokeRelays: plan.revokeRelays.length,
        signRelays: plan.signRelays.length,
      };
      if (left.revoke + left.sign + left.revokeRelays + left.signRelays === 0)
        return { kind: "saved" };
      return {
        kind: "interrupted",
        message,
        done: saveRun.done,
        left,
        rows: adopted,
      };
    },
    [queryClient, refresh, refetch],
  );

  /**
   * Saves the edited delegates: refuses an invalid split, a delegation before
   * the account is set up and funded (spec/plan/voting-account.md "Decided"
   * 1), one that would close a cycle (ADR 0017) and a key that cannot pay the
   * revocations; then revokes, signs and publishes the delegations, then the
   * relays. A step that fails after others landed ends the save
   * `interrupted`: the chain and the indexer are read again and the steps left
   * are counted (finding 5); a failure before any step landed is thrown.
   */
  const save = useCallback(
    async (
      { total, rows }: { total: bigint; rows: DelegateRow[] },
      /** Progress per step, ids as `saveSteps` names them (the profile's live panel). */
      onProgress?: SaveProgress,
    ): Promise<SaveOutcome> => {
      const found = query.data?.kind === "found" ? query.data : null;
      const current = found?.delegations ?? [];
      const own = planDelegateChanges({ total, rows, current });
      if (own.kind === "invalid") throw new Error(own.reason);
      const ctx = await publishable();
      const side = await managerSide();

      if (own.sign.length > 0) {
        const votingAccount = side.link.delegator;
        if ((await side.client.getBalance({ address: votingAccount })) === 0n) {
          throw new Error(
            "Set up and fund your voting account before you sign a delegation.",
          );
        }
        const edges = await delegationEdgesThroughManager(ctx);
        for (const { delegate } of own.sign) {
          const cycle = findCycle(edges, { from: side.owner, to: delegate });
          if (cycle.cycle)
            throw new Error(
              `This delegation would close a loop: ${cycle.path.join(" → ")}.`,
            );
        }
      }
      const voices = found?.voices ?? [];
      const plan = planSave({
        total,
        rows,
        current,
        voices,
        relays: found?.relays ?? [],
      });
      if (plan.kind === "invalid") throw new Error(plan.reason);
      if (
        plan.revoke.length +
          plan.sign.length +
          plan.revokeRelays.length +
          plan.signRelays.length ===
        0
      )
        throw new Error("Nothing changed.");
      await requireFloat(side, plan.revoke.length + plan.revokeRelays.length);

      const saveRun: SaveRun = { hashes: [], done: 0 };
      try {
        if (plan.revoke.length > 0) {
          const report = reporter(onProgress, "revoke");
          for (const d of plan.revoke)
            saveRun.hashes.push(await revokeOne(side, d.delegation, report));
          askUnpublish(plan.revoke.map((d) => d.tripleId));
          saveRun.done += 1;
          report?.({ phase: "done" });
        }
        for (const [i, { delegate, domainId, cap }] of plan.sign.entries()) {
          const report = reporter(onProgress, `sign:${i}`);
          const to = await delegateSide(side, delegate);
          const unsigned = buildDelegation({
            config: ctx.config,
            managerLink: side.link,
            delegateManager: to.manager,
            delegateLink: to.delegateLink,
            domainId,
            capPerQuest: cap,
          });
          saveRun.hashes.push(
            ...(await signAndPublish(
              ctx,
              side,
              { kind: "delegation", to: delegate, unsigned },
              report,
            )),
          );
          saveRun.done += 1;
          report?.({ phase: "done" });
        }
        await applyRelays(
          ctx,
          side,
          voices,
          plan.revokeRelays,
          plan.signRelays,
          onProgress,
          saveRun,
        );
      } catch (error) {
        if (saveRun.done === 0) throw error;
        const message =
          error instanceof Error ? error.message.split("\n")[0] : String(error);
        return interrupted({
          total,
          rows,
          before: current.map((d) => d.hash),
          message,
          saveRun,
        });
      }
      await refreshAfterTx(queryClient, saveRun.hashes);
      await refresh();
      return { kind: "saved" };
    },
    [
      query.data,
      publishable,
      managerSide,
      requireFloat,
      revokeOne,
      delegateSide,
      signAndPublish,
      applyRelays,
      queryClient,
      refresh,
      interrupted,
    ],
  );

  /**
   * What "Pass on to my delegates" does for the carried voice `hash` (ADR
   * 0017): its relays at the current shares, as `planRelayChanges` plans them;
   * null without a delegate or when the voice is not carried.
   */
  const passOnPlan = useCallback(
    (hash: Hex): RelayChanges<SignedRelay> | null => {
      if (query.data?.kind !== "found" || query.data.delegations.length === 0)
        return null;
      const voice = query.data.voices.find(
        (v) => v.hash.toLowerCase() === hash.toLowerCase(),
      );
      if (!voice) return null;
      return planRelayChanges({
        voices: [voice],
        shares: currentShares(query.data.delegations),
        live: query.data.relays,
      });
    },
    [query.data],
  );

  /** Passes the carried voice `hash` on to the wallet's delegates: one signature per missing relay. */
  const passOn = useCallback(
    async (hash: Hex) => {
      const plan = passOnPlan(hash);
      if (!plan) throw new Error("You have no delegate to pass it on to.");
      if (plan.skipped.length > 0)
        throw new Error(skippedLine(plan.skipped[0]));
      const ctx = await publishable();
      const side = await managerSide();
      await requireFloat(side, plan.revoke.length);
      const voices = query.data?.kind === "found" ? query.data.voices : [];
      const hashes = await applyRelays(
        ctx,
        side,
        voices,
        plan.revoke,
        plan.sign,
      );
      await refreshAfterTx(queryClient, hashes);
      await refresh();
    },
    [
      passOnPlan,
      publishable,
      managerSide,
      requireFloat,
      query.data,
      applyRelays,
      queryClient,
      refresh,
    ],
  );

  return {
    /** The domain "every quest": the collection the enforcer was deployed with. */
    collectionId:
      deployment.kind === "deployed" ? deployment.config.collectionId : null,
    /** A Quest publisher shares new delegations: they ask for no transaction (ADR 0027). */
    publisher: deployment.kind === "deployed" ? deployment.publisher : null,
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    save,
    revoke,
    passOnPlan,
    passOn,
  };
}
