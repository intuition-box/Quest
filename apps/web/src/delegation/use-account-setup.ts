import { useCallback } from "react";

import {
  buildAddSignerUserOp,
  buildKeySetupCall,
  buildSetupCall,
  createAndKeepManagerKey,
  DEFAULT_SETUP_OPTIONS,
  planSetup,
  readSetupState,
  sendKeySetupCall,
  signAddSignerUserOp,
  submitAddSigner,
  type SetupAmounts,
  type SetupContext,
  type SetupPlan,
  type SetupPlanStep,
  type SetupSigner,
  type SetupState,
  type SetupStepId,
} from "@intuition-box/core/delegation/account-setup";
import { loadManagerKey } from "@intuition-box/core/delegation/manager-key-store";
import {
  buildManagerLink,
  signManagerLink,
} from "@intuition-box/core/delegation/manager-link";
import {
  keepManagerLink,
  loadKeptManagerLink,
  markKeptManagerLinkPublished,
  type KeptManagerLink,
} from "@intuition-box/core/delegation/manager-link-store";
import {
  accountLinkTriples,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  type ManagerPublication,
} from "@intuition-box/core/delegation/publication";
import { askPublisher } from "@intuition-box/core/delegation/publisher-client";
import type { PackedUserOp } from "@intuition-box/core/delegation/user-operation";
import { preflightCall } from "@intuition-box/core/delegation/vote";
import {
  APPROVAL_DEPOSIT,
  APPROVAL_NONE,
  buildApproveCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
} from "@intuition-box/core/delegation/voting-account";
import { useQuery } from "@tanstack/react-query";
import { maxUint256, type Address, type Hex } from "viem";

import { hashDataToIPFS } from "@/intuition/ipfs-utils";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
  DELEGATION_QUERY,
  useDelegationEnv,
  type TxProgress,
} from "./use-delegation-env";

/**
 * The one-time setup of the delegation account (spec/plan/delegation-account.md
 * "Setup", ADRs 0042, 0065, 0070): the voting account, the browser key and
 * its float, the delegation account with the key added, the manager link signed and
 * published. Where it stands is read from the chain, this browser's key store
 * and the published links on every load, so a sequence interrupted midway
 * resumes at its first missing step. Each step names who acts: a wallet
 * popup (a transaction or a signature), this browser's key, or the Quest
 * publisher.
 */

/** Who acts in a step of the sequence: `planSetup`'s signers, and the publisher sharing the link. */
export type SetupActor = SetupSigner | "publisher";

/** The link's publication: by the Quest publisher at its cost, or by the wallet when it is unavailable. */
export type SetupSequenceStepId = SetupStepId | "publish-manager-link";

export type SetupSequenceStep = { id: SetupSequenceStepId; by: SetupActor };

export type AccountSetupView = {
  state: SetupState;
  /** The steps left, in order; empty once set up. */
  steps: SetupSequenceStep[];
  /** Wallet popups the steps open (the publisher's share opens none). */
  popups: number;
  /** Why the sequence cannot run: a delegation account taken over, or two live links (ADR 0048). */
  blocked: Extract<SetupPlan, { kind: "blocked" }>["reason"] | null;
  /** The manager link this browser signed, kept until the indexer serves it (ADR 0071). */
  kept: KeptManagerLink | null;
  ready: boolean;
};

export type AccountSetupStatus =
  | { kind: "no-wallet" }
  | { kind: "no-client" }
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "read"; setup: AccountSetupView };

export type SetupProgressEvent =
  | { phase: "start" }
  | { phase: "confirming"; hash: Hex }
  | { phase: "done"; hash?: Hex }
  | { phase: "failed"; message: string };
export type SetupProgress = (
  id: SetupSequenceStepId,
  event: SetupProgressEvent,
) => void;

/** The amounts the user typed: the budget and the key's float (spec "Setup"). */
export type SetupInput = { amounts: SetupAmounts };

/**
 * The manager link's cap per quest: no limit (ADR 0073). The voting
 * account's budget bounds what goes through the link, and an own vote
 * carries no cap anyway (ADR 0033).
 */
export const MANAGER_LINK_CAP = maxUint256;

/** The sequence's steps: the plan's, then the link's publication while it is not published. */
function sequenceOf(
  plan: SetupPlan,
  kept: KeptManagerLink | null,
): SetupSequenceStep[] {
  if (plan.kind === "blocked") return [];
  const steps: SetupSequenceStep[] = plan.steps.map((s) => ({
    id: s.id,
    by: s.signer,
  }));
  const signsLink = plan.steps.some((s) => s.id === "sign-manager-link");
  if (signsLink || (kept && !kept.published))
    steps.push({ id: "publish-manager-link", by: "publisher" });
  return steps;
}

/**
 * `planSetup` needs typed amounts with `oneTransfer` (ADR 0065); before the
 * user types any, the plan reads with placeholders that only tell whether a
 * budget already sits on the key, never what is sent.
 */
const PLACEHOLDER: SetupAmounts = { budget: 1n, float: 1n };

export function useAccountSetup() {
  const env = useDelegationEnv();
  const {
    wallet,
    client,
    deployment,
    scanFrom,
    keys,
    managerLinks,
    ready,
    send,
    runAccountOp,
    walletSubmitter,
    keySubmitter,
    refresh,
  } = env;

  const context = useCallback(async (): Promise<SetupContext> => {
    if (!client || deployment.kind !== "deployed" || scanFrom === null)
      throw new Error("Delegation is not available on this network");
    return {
      config: deployment.config,
      client,
      keys,
      links: await managerLinks(),
      fromBlock: scanFrom,
    };
  }, [client, deployment, scanFrom, keys, managerLinks]);

  const query = useQuery({
    queryKey: [...DELEGATION_KEY, "account-setup", wallet ?? null],
    queryFn: async (): Promise<AccountSetupView> => {
      if (!wallet) throw new Error("Connect a wallet first");
      const ctx = await context();
      const [state, kept] = await Promise.all([
        readSetupState(ctx, wallet),
        loadKeptManagerLink(DELEGATION_CHAIN_ID, wallet, keys),
      ]);
      const plan = planSetup(state, DEFAULT_SETUP_OPTIONS, PLACEHOLDER);
      const steps = sequenceOf(plan, kept);
      return {
        state,
        steps,
        popups: steps.filter(
          (s) => s.by === "wallet-tx" || s.by === "wallet-signature",
        ).length,
        blocked: plan.kind === "blocked" ? plan.reason : null,
        kept,
        ready: plan.kind === "steps" && steps.length === 0,
      };
    },
    enabled:
      !!wallet &&
      !!client &&
      deployment.kind === "deployed" &&
      scanFrom !== null,
    ...DELEGATION_QUERY,
  });

  /** The key this browser keeps for the wallet, or a programmer's mistake when the plan said it exists. */
  const requireKey = useCallback(
    async (owner: Address) => {
      const key = await loadManagerKey(DELEGATION_CHAIN_ID, owner, keys);
      if (!key)
        throw new Error(
          "This browser keeps no key for your wallet: reload the page to restart the setup",
        );
      return key;
    },
    [keys],
  );

  /** Publishes the kept link: by the Quest publisher, else by the wallet with `(wallet, has voting account, VA)`. */
  const publishLink = useCallback(
    async (owner: Address, on: TxProgress): Promise<Hex | undefined> => {
      const kept = await loadKeptManagerLink(DELEGATION_CHAIN_ID, owner, keys);
      if (!kept || kept.published) return undefined;
      if (deployment.kind !== "deployed" || !client)
        throw new Error("Delegation is not available on this network");
      const publication: ManagerPublication = {
        chainId: DELEGATION_CHAIN_ID,
        kind: "manager-link",
        from: owner,
        to: owner,
        delegation: kept.link,
      };
      const asked = deployment.publisher
        ? await askPublisher(publication)
        : ({ kind: "unavailable" } as const);
      if (asked.kind === "refused")
        throw new Error(
          `The Quest publisher refused your manager link: ${asked.message}`,
        );
      if (asked.kind === "published") {
        await markKeptManagerLinkPublished(DELEGATION_CHAIN_ID, owner, keys);
        return asked.transactions.at(-1)?.hash;
      }
      const predicateId = deployment.predicates.hasDelegationManagerId;
      if (!predicateId)
        throw new Error(
          "No “has delegation manager” predicate on this network: your manager link stays in this browser",
        );
      const plan = await prepareManagerLinkPublication({
        client,
        pin: async (thing) => (await hashDataToIPFS(thing)).ipfsHash,
        multivault: deployment.config.multivault,
        predicateId,
        publication,
      });
      if (plan.kind === "pin-failed")
        throw new Error(
          `Your manager link could not be pinned: ${plan.reason}`,
        );
      const votingAccount = (
        await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)
      ).address;
      const accountCalls = await prepareAccountLinks({
        client,
        multivault: deployment.config.multivault,
        triples: accountLinkTriples({
          predicates: deployment.predicates,
          wallet: owner,
          votingAccount,
        }),
      });
      let last: Hex | undefined;
      for (const call of [...plan.calls, ...accountCalls])
        last = (await send(call, on)).hash;
      await markKeptManagerLinkPublished(DELEGATION_CHAIN_ID, owner, keys);
      return last;
    },
    [keys, deployment, client, send],
  );

  /**
   * Runs the steps left, in order, each read against fresh chain state. A
   * failure stops the sequence and is reported on its step; the next run
   * re-reads the chain and starts from there.
   */
  const run = useCallback(
    async ({ amounts }: SetupInput, onProgress?: SetupProgress) => {
      const { wallet: owner, walletClient } = await ready();
      const ctx = await context();
      const plan = planSetup(
        await readSetupState(ctx, owner),
        DEFAULT_SETUP_OPTIONS,
        amounts,
      );
      if (plan.kind === "blocked") {
        throw new Error(
          plan.reason === "manager-taken-over"
            ? "Your wallet is no longer a signer of your delegation account: use Revoke everything"
            : "Two live manager links name your wallet: revoke everything, then set up again",
        );
      }
      const steps = sequenceOf(
        plan,
        await loadKeptManagerLink(DELEGATION_CHAIN_ID, owner, keys),
      );
      let signedOp: PackedUserOp | null = null;
      let current: SetupSequenceStepId | null = null;
      const on = (id: SetupSequenceStepId): TxProgress => ({
        submitted: (hash) => onProgress?.(id, { phase: "confirming", hash }),
      });
      try {
        for (const step of steps) {
          current = step.id;
          onProgress?.(step.id, { phase: "start" });
          const state = await readSetupState(ctx, owner);
          const hash = await runStep(
            step,
            plan.kind === "steps" ? plan.steps : [],
            state,
          );
          onProgress?.(step.id, { phase: "done", hash });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message.split("\n")[0] : String(error);
        if (current) onProgress?.(current, { phase: "failed", message });
        throw error;
      } finally {
        await refresh();
      }

      async function runStep(
        step: SetupSequenceStep,
        planned: SetupPlanStep[],
        state: SetupState,
      ): Promise<Hex | undefined> {
        const planStep = planned.find((s) => s.id === step.id);
        switch (step.id) {
          case "create-key":
            await createAndKeepManagerKey(DELEGATION_CHAIN_ID, owner, keys);
            return undefined;
          case "sign-add-signer": {
            if (!state.key)
              throw new Error(
                "No key to add: reload the page to restart the setup",
              );
            const withInitCode =
              planStep?.id === "sign-add-signer"
                ? planStep.withInitCode
                : !state.managerDeployed;
            const op = await buildAddSignerUserOp(ctx.client, {
              chainId: DELEGATION_CHAIN_ID,
              manager: state.manager,
              key: state.key,
              withInitCode,
            });
            signedOp = await signAddSignerUserOp(
              walletClient,
              op,
              DELEGATION_CHAIN_ID,
            );
            return undefined;
          }
          case "submit-add-signer": {
            if (!signedOp)
              throw new Error("Nothing signed to submit: run the setup again");
            const submitter =
              step.by === "key"
                ? keySubmitter(await requireKey(owner))
                : await walletSubmitter(on(step.id));
            const result = await submitAddSigner({
              chainId: DELEGATION_CHAIN_ID,
              op: signedOp,
              submitter,
            });
            if (!result.ok)
              throw new Error(
                `Adding your browser key failed: ${result.message}`,
              );
            return result.hash;
          }
          case "sign-manager-link": {
            const unsigned = await buildManagerLink({
              config: ctx.config,
              wallet: owner,
              capPerQuest: MANAGER_LINK_CAP,
              manager: state.manager,
            });
            await keepManagerLink(
              DELEGATION_CHAIN_ID,
              owner,
              await signManagerLink(
                walletClient,
                unsigned,
                DELEGATION_CHAIN_ID,
              ),
              keys,
            );
            return undefined;
          }
          case "publish-manager-link":
            return publishLink(owner, on(step.id));
          case "deploy-voting-account":
          case "forward-budget":
            if (step.by === "key") {
              const call = await buildKeySetupCall(
                ctx.config,
                state,
                step.id,
                amounts,
              );
              const sent = await sendKeySetupCall(ctx.client, {
                call,
                submitter: keySubmitter(await requireKey(owner)),
              });
              if (!sent.ok)
                throw new Error(
                  `Your browser key could not send it: ${sent.message.split("\n")[0]}`,
                );
              return sent.hash;
            }
            if (step.id === "forward-budget")
              throw new Error("Only the key forwards the budget");
            return (
              await send(
                await buildSetupCall(ctx.config, state, step.id, amounts),
                on(step.id),
              )
            ).hash;
          default:
            return (
              await send(
                await buildSetupCall(ctx.config, state, step.id, amounts),
                on(step.id),
              )
            ).hash;
        }
      }
    },
    [
      ready,
      context,
      keys,
      refresh,
      keySubmitter,
      requireKey,
      walletSubmitter,
      publishLink,
      send,
    ],
  );

  /** Sends `amount` from the wallet to this browser's key, for its gas: one popup. */
  const topUpKey = useCallback(
    async (amount: bigint, on?: TxProgress) => {
      const { wallet: owner } = await ready();
      const key = await requireKey(owner);
      if (amount <= 0n) throw new Error("Enter an amount above 0.");
      const { hash } = await send({ to: key.address, value: amount }, on);
      await refresh();
      return hash;
    },
    [ready, requireKey, send, refresh],
  );

  /** Adds `amount` to the voting account's budget from the wallet: one popup. */
  const fundBudget = useCallback(
    async (amount: bigint) => {
      const { wallet: owner } = await ready();
      await send(
        buildFundCall(
          (await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)).address,
          amount,
        ),
      );
      await refresh();
    },
    [ready, send, refresh],
  );

  /** Sends `amount` of the budget back to the wallet: the voting account's own operation, the wallet signing (ADR 0012). */
  /** Gives (true) or takes back (false) the voting account's DEPOSIT approval on the MultiVault: one wallet transaction. */
  const setDepositApproval = useCallback(
    async (allowed: boolean) => {
      const { wallet: owner } = await ready();
      if (deployment.kind !== "deployed")
        throw new Error("Delegation is not deployed on this network");
      await send(
        buildApproveCall(
          deployment.config.multivault,
          (await deriveVotingAccount(DELEGATION_CHAIN_ID, owner)).address,
          allowed ? APPROVAL_DEPOSIT : APPROVAL_NONE,
        ),
      );
      await refresh();
    },
    [ready, send, refresh, deployment],
  );

  const withdraw = useCallback(
    async (amount: bigint) => {
      const view = query.data;
      if (!view) throw new Error("Voting account not loaded yet");
      if (amount > view.state.budget)
        throw new Error("That is more than the voting account holds.");
      const { wallet: owner, client: c } = await ready();
      const check = await preflightCall(c, view.state.votingAccount, {
        to: owner,
        value: amount,
      });
      if (!check.ok) throw new Error(check.message);
      await runAccountOp(
        await buildWithdrawBudgetUserOp(c, {
          chainId: DELEGATION_CHAIN_ID,
          votingAccount: view.state.votingAccount,
          wallet: owner,
          amount,
        }),
      );
      await refresh();
    },
    [query.data, ready, runAccountOp, refresh],
  );

  const status: AccountSetupStatus = !wallet
    ? { kind: "no-wallet" }
    : !client || scanFrom === null
      ? { kind: "no-client" }
      : query.error
        ? {
            kind: "failed",
            message: (query.error instanceof Error
              ? query.error.message
              : String(query.error)
            ).split("\n")[0],
          }
        : query.data
          ? { kind: "read", setup: query.data }
          : { kind: "loading" };

  return { status, run, topUpKey, fundBudget, withdraw, setDepositApproval };
}
