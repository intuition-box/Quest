import {
  concatHex,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";

import { activeManager, type ManagerLinkReader } from "./active-manager";
import {
  addSignerCallData,
  buildDeployManagerCall,
  readManagerState,
  type DelegationAccount,
} from "./delegation-account";
import { FRAMEWORK } from "./framework";
import { createManagerKey, type ManagerKey } from "./manager-key";
import {
  loadManagerKey,
  saveManagerKey,
  type KeyStorage,
} from "./manager-key-store";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import {
  buildUserOp,
  runUserOp,
  signUserOpWithWallet,
  type PackedUserOp,
  type Submitter,
  type UserOpResult,
} from "./user-operation";
import {
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  deriveVotingAccount,
  readVotingAccountState,
  type WalletCall,
} from "./voting-account";

/**
 * The one-time setup (spec/plan/delegation-account.md "Setup"): the voting
 * account (deploy, approve DEPOSIT, fund the budget), the delegation account
 * (deploy, `addSigner(browser key)` signed by the wallet), the key's gas
 * float, the manager link. It runs as one guided sequence at the first action
 * (ADR 0042); `readSetupState` says which parts are done and `planSetup` lists
 * the rest, so an interrupted sequence resumes where it stopped.
 *
 * This module sends no wallet transaction: it returns the calls the wallet
 * sends. The manager link is built and signed by `buildManagerLink` and
 * `signManagerLink` (manager-link.ts), its cap per quest typed by the user.
 */

export type SetupContext = {
  config: QuestVoteEnforcerConfig;
  /** Code, balances, the approval logs, the delegation account's signers, the link's signature and liveness. */
  client: PublicClient;
  /** Where this browser keeps its delegation account key. */
  keys: KeyStorage;
  /** The wallet's published manager links, as `activeManager` reads them. */
  links: ManagerLinkReader;
  /** First block of the approval scan: the enforcer's deployment block (`readVotingAccountState`). */
  fromBlock: bigint;
};

export type SetupState = {
  wallet: Address;
  votingAccount: Address;
  /** The DA the live manager link names, DA v1 when there is none (ADR 0036). */
  manager: DelegationAccount;
  votingAccountDeployed: boolean;
  /** The wallet's latest approval of its voting account is DEPOSIT only (ADR 0012). */
  depositApproved: boolean;
  budget: bigint;
  managerDeployed: boolean;
  walletIsManagerSigner: boolean;
  /** The key this browser keeps for the wallet, null when none. */
  key: Address | null;
  keyIsManagerSigner: boolean;
  keyFloat: bigint;
  /** `ambiguous`: two or more distinct live links, no DA picked (`activeManager`). */
  managerLink: "live" | "missing" | "ambiguous";
};

/** Reads which parts of the setup are done, from the chain, this browser's key store and the published links. */
export async function readSetupState(
  ctx: SetupContext,
  wallet: Address,
): Promise<SetupState> {
  const { chainId, multivault } = ctx.config;
  const [votingAccount, active, key] = await Promise.all([
    deriveVotingAccount(chainId, wallet),
    activeManager(
      { config: ctx.config, client: ctx.client, links: ctx.links },
      wallet,
    ),
    loadManagerKey(chainId, wallet, ctx.keys),
  ]);
  // an ambiguous result picks no DA: the state reads the first link’s, and the plan stops before any step
  const manager =
    active.kind === "ambiguous" ? active.links[0].manager : active.manager;
  const [account, managerState, keyFloat] = await Promise.all([
    readVotingAccountState(ctx.client, {
      wallet,
      votingAccount: votingAccount.address,
      multivault,
      fromBlock: ctx.fromBlock,
    }),
    readManagerState(ctx.client, {
      dm: manager.address,
      wallet,
      key: key?.address,
    }),
    key ? ctx.client.getBalance({ address: key.address }) : Promise.resolve(0n),
  ]);
  return {
    wallet,
    votingAccount: votingAccount.address,
    manager,
    votingAccountDeployed: account.deployed,
    depositApproved: account.approval === "deposit",
    budget: account.balance,
    managerDeployed: managerState.deployed,
    walletIsManagerSigner: managerState.walletIsSigner,
    key: key?.address ?? null,
    keyIsManagerSigner: managerState.keyIsSigner,
    keyFloat,
    managerLink:
      active.kind === "linked"
        ? "live"
        : active.kind === "default"
          ? "missing"
          : "ambiguous",
  };
}

/**
 * Who acts in a step: a wallet transaction (a popup), a wallet signature (a
 * popup), or this browser's key (no popup).
 */
export type SetupSigner = "wallet-tx" | "wallet-signature" | "key";

export type SetupPlanStep =
  | {
      id: "approve-deposit" | "fund-budget" | "deploy-manager" | "send-float";
      signer: "wallet-tx";
    }
  /** The SimpleFactory call, sent by the wallet or, once it holds its float, by the key (ADR 0065). */
  | { id: "deploy-voting-account"; signer: "wallet-tx" | "key" }
  /** One transfer of budget plus float, from the wallet to the key (ADR 0065). */
  | { id: "send-float-and-budget"; signer: "wallet-tx" }
  /** The key holds the budget and forwards it to the voting account (ADR 0065). */
  | { id: "forward-budget"; signer: "key" }
  /** The key is generated and kept in this browser. */
  | { id: "create-key"; signer: "key" }
  /** The wallet signs the DA's `addSigner(key)` user operation; with `withInitCode`, the operation also deploys the DA. */
  | { id: "sign-add-signer"; signer: "wallet-signature"; withInitCode: boolean }
  /** The signed operation goes to `handleOps`, sent by the wallet or, once it holds its float, by the key. */
  | { id: "submit-add-signer"; signer: "wallet-tx" | "key" }
  | { id: "sign-manager-link"; signer: "wallet-signature" };

export type SetupStepId = SetupPlanStep["id"];

export type SetupPlan =
  | { kind: "steps"; steps: SetupPlanStep[] }
  | {
      kind: "blocked";
      reason:
        /** The DA exists and the wallet is no longer its signer: a key took it over (manager recovery, ADR 0036). */
        | "manager-taken-over"
        /** Two or more live manager links: the tie rule is open (step 4 plan, Q4). */
        | "ambiguous-manager-link";
    };

/** The popup savers of ADRs 0045 and 0065. */
export type SetupOptions = {
  /** The float is sent before `addSigner`, and the key submits the wallet-signed `addSigner` operation. */
  floatFirst: boolean;
  /** The `addSigner` operation carries the DA's initCode, in place of a SimpleFactory deploy transaction. */
  deployByInitCode: boolean;
  /** The key, paid its float first, sends the voting account's SimpleFactory deployment (ADR 0065). */
  keyDeploysVotingAccount?: boolean;
  /** The wallet sends budget plus float to the key in one transfer; the key forwards the budget (ADR 0065). */
  oneTransfer?: boolean;
};

/**
 * Every saver on: ADR 0045's, confirmed on the fork (ADR 0056), and ADR 0065's,
 * proven with a fresh wallet on 13579 (contracts/SECURITY_REVIEW.md, "Setup
 * savers on 13579"): 4 popups for a fresh wallet instead of 8. `planSetup`
 * then needs the typed amounts.
 */
export const DEFAULT_SETUP_OPTIONS: SetupOptions = {
  floatFirst: true,
  deployByInitCode: true,
  keyDeploysVotingAccount: true,
  oneTransfer: true,
};

/**
 * The steps left, in the plan's order (ADR 0042), each part skipped when done.
 * The budget and the float count as done once above zero; their amounts are
 * the user's (`buildSetupCall`). With `oneTransfer`, the typed `amounts` tell
 * a budget still held by the key (ADR 0065).
 */
export function planSetup(
  state: SetupState,
  options: SetupOptions = DEFAULT_SETUP_OPTIONS,
  amounts?: SetupAmounts,
): SetupPlan {
  if (state.managerLink === "ambiguous")
    return { kind: "blocked", reason: "ambiguous-manager-link" };
  if (state.managerDeployed && !state.walletIsManagerSigner)
    return { kind: "blocked", reason: "manager-taken-over" };
  if (options.oneTransfer && !amounts)
    throw new Error("planSetup needs the typed amounts with oneTransfer");

  // ADR 0065: the key is created and paid first, its float sent once, before the voting account's steps
  const keyFirst = Boolean(
    options.keyDeploysVotingAccount || options.oneTransfer,
  );
  const steps: SetupPlanStep[] = keyFirst
    ? keyFirstAccountSteps(state, options, amounts)
    : walletAccountSteps(state);

  const addKey = !state.keyIsManagerSigner;
  const withInitCode = options.deployByInitCode && !state.managerDeployed;
  if (!state.managerDeployed && !withInitCode)
    steps.push({ id: "deploy-manager", signer: "wallet-tx" });
  const float: SetupPlanStep[] =
    !keyFirst && state.keyFloat === 0n
      ? [{ id: "send-float", signer: "wallet-tx" }]
      : [];
  const floatFirst = options.floatFirst || keyFirst;
  if (floatFirst) steps.push(...float);
  if (addKey) {
    steps.push({
      id: "sign-add-signer",
      signer: "wallet-signature",
      withInitCode,
    });
    steps.push({
      id: "submit-add-signer",
      signer: floatFirst ? "key" : "wallet-tx",
    });
  }
  if (!floatFirst) steps.push(...float);
  if (state.managerLink === "missing")
    steps.push({ id: "sign-manager-link", signer: "wallet-signature" });
  return { kind: "steps", steps };
}

/** The voting account's steps as the plan wrote them (ADR 0042), then the key. */
function walletAccountSteps(state: SetupState): SetupPlanStep[] {
  const steps: SetupPlanStep[] = [];
  if (!state.votingAccountDeployed)
    steps.push({ id: "deploy-voting-account", signer: "wallet-tx" });
  if (!state.depositApproved)
    steps.push({ id: "approve-deposit", signer: "wallet-tx" });
  if (state.budget === 0n)
    steps.push({ id: "fund-budget", signer: "wallet-tx" });
  if (state.key === null) steps.push({ id: "create-key", signer: "key" });
  return steps;
}

/**
 * ADR 0065: the key, then its float (with the budget under `oneTransfer`),
 * then the voting account. An empty voting account and a key holding more than
 * the typed budget mean the budget is on the key: it is forwarded, also after
 * a forward that failed, which left both balances as they were.
 */
function keyFirstAccountSteps(
  state: SetupState,
  options: SetupOptions,
  amounts: SetupAmounts | undefined,
): SetupPlanStep[] {
  const steps: SetupPlanStep[] = [];
  if (state.key === null) steps.push({ id: "create-key", signer: "key" });
  const budgetOnKey = Boolean(
    options.oneTransfer &&
    amounts &&
    state.budget === 0n &&
    state.keyFloat > amounts.budget,
  );
  const sendBoth = Boolean(
    options.oneTransfer && state.budget === 0n && state.keyFloat === 0n,
  );
  if (sendBoth)
    steps.push({ id: "send-float-and-budget", signer: "wallet-tx" });
  else if (state.keyFloat === 0n)
    steps.push({ id: "send-float", signer: "wallet-tx" });
  if (!state.votingAccountDeployed) {
    steps.push({
      id: "deploy-voting-account",
      signer: options.keyDeploysVotingAccount ? "key" : "wallet-tx",
    });
  }
  if (sendBoth || budgetOnKey)
    steps.push({ id: "forward-budget", signer: "key" });
  else if (state.budget === 0n)
    steps.push({ id: "fund-budget", signer: "wallet-tx" });
  if (!state.depositApproved)
    steps.push({ id: "approve-deposit", signer: "wallet-tx" });
  return steps;
}

/** How many wallet popups the steps open: each transaction and each signature. */
export function popupCount(steps: readonly SetupPlanStep[]): number {
  return steps.filter((step) => step.signer !== "key").length;
}

/** The amounts the user typed for this setup, in wei (spec "Setup": never a constant). */
export type SetupAmounts = { budget: bigint; float: bigint };

/** The wallet's transaction for a plain call step. */
export async function buildSetupCall(
  config: QuestVoteEnforcerConfig,
  state: SetupState,
  id:
    | "deploy-voting-account"
    | "approve-deposit"
    | "fund-budget"
    | "deploy-manager"
    | "send-float"
    | "send-float-and-budget",
  amounts: SetupAmounts,
): Promise<WalletCall> {
  switch (id) {
    case "deploy-voting-account":
      return buildDeployCall(
        await deriveVotingAccount(config.chainId, state.wallet),
      );
    case "approve-deposit":
      return buildApproveCall(config.multivault, state.votingAccount);
    case "fund-budget":
      return buildFundCall(state.votingAccount, amounts.budget);
    case "deploy-manager":
      return buildDeployManagerCall(state.manager);
    case "send-float":
      if (state.key === null)
        throw new Error("No key to send the float to: create the key first");
      if (amounts.float <= 0n) throw new Error("The float must be positive");
      return { to: state.key, value: amounts.float };
    case "send-float-and-budget":
      if (state.key === null)
        throw new Error(
          "No key to send the float and budget to: create the key first",
        );
      if (amounts.float <= 0n || amounts.budget <= 0n)
        throw new Error("The float and the budget must be positive");
      return { to: state.key, value: amounts.budget + amounts.float };
  }
}

/**
 * The key's transaction for a key step of ADR 0065: the voting account's
 * SimpleFactory deployment (the wallet's call: same initcode and salt, the
 * wallet its owner, the same address), or the budget's forward to it.
 */
export async function buildKeySetupCall(
  config: QuestVoteEnforcerConfig,
  state: SetupState,
  id: "deploy-voting-account" | "forward-budget",
  amounts: SetupAmounts,
): Promise<WalletCall & { data: Hex }> {
  if (state.key === null)
    throw new Error("No key to send the call: create the key first");
  switch (id) {
    case "deploy-voting-account":
      return buildDeployCall(
        await deriveVotingAccount(config.chainId, state.wallet),
      );
    case "forward-budget":
      if (amounts.budget <= 0n) throw new Error("The budget must be positive");
      // the key keeps the rest for its gas: it must hold more than the budget
      if (state.keyFloat <= amounts.budget)
        throw new Error(
          "The key holds no more than the budget: it cannot forward it and pay the gas",
        );
      return { to: state.votingAccount, data: "0x", value: amounts.budget };
  }
}

export type KeySetupResult =
  | { ok: true; hash: Hex }
  | { ok: false; hash: Hex | null; message: string };

/**
 * Sends a key step's call with the gas estimated from the key. A failure is a
 * value: the chain is unchanged, so the next `planSetup` shows the step again.
 */
export async function sendKeySetupCall(
  client: Pick<PublicClient, "estimateGas">,
  {
    call,
    submitter,
  }: { call: WalletCall & { data: Hex }; submitter: Submitter },
): Promise<KeySetupResult> {
  let gas: bigint;
  try {
    gas = await client.estimateGas({
      account: submitter.address,
      to: call.to,
      data: call.data,
      value: call.value,
    });
  } catch (error) {
    return {
      ok: false,
      hash: null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  try {
    const { hash, receipt } = await submitter.send({ ...call, gas });
    return receipt.status === "success"
      ? { ok: true, hash }
      : { ok: false, hash, message: "The transaction reverted" };
  } catch (error) {
    return {
      ok: false,
      hash: null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Generates this browser's key for `wallet` and keeps it. */
export async function createAndKeepManagerKey(
  chainId: number,
  wallet: Address,
  keys: KeyStorage,
): Promise<ManagerKey> {
  const key = createManagerKey();
  await saveManagerKey(chainId, wallet, key, keys);
  return key;
}

/** Call gas of `addSigner`, as run on 13579 (step 4 stress test). */
const ADD_SIGNER_CALL_GAS = 300_000n;
/**
 * Verification gas when the EntryPoint first deploys the DA (proxy creation
 * and `initialize`) then validates: a margin to be measured on the fork (ADR
 * 0045). The operation asks no fee, so the margin costs nothing.
 */
const DEPLOY_VERIFICATION_GAS = 1_000_000n;

/**
 * The DA's unsigned `addSigner(key)` operation. With `withInitCode` it carries
 * the EntryPoint v0.7 initCode: the SimpleFactory's address then its
 * `deploy(initCode, salt)` calldata, the same deployment `buildDeployManagerCall`
 * sends.
 */
export async function buildAddSignerUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    manager,
    key,
    withInitCode,
  }: {
    chainId: number;
    manager: DelegationAccount;
    key: Address;
    withInitCode: boolean;
  },
): Promise<PackedUserOp> {
  return buildUserOp(client, {
    chainId,
    sender: manager.address,
    callData: addSignerCallData(key),
    callGasLimit: ADD_SIGNER_CALL_GAS,
    ...(withInitCode
      ? {
          initCode: concatHex([
            FRAMEWORK.simpleFactory,
            buildDeployManagerCall(manager).data,
          ]),
          verificationGasLimit: DEPLOY_VERIFICATION_GAS,
        }
      : {}),
  });
}

/** The wallet, the DA's first signer, signs the `addSigner` operation (EIP-712 on the MultiSigDeleGator domain). */
export function signAddSignerUserOp(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  op: PackedUserOp,
  chainId: number,
): Promise<PackedUserOp> {
  return signUserOpWithWallet(wallet, op, {
    chainId,
    accountName: "MultiSigDeleGator",
  });
}

/**
 * Submits the signed `addSigner` operation and reads its outcome. The key
 * submits it through `keySubmitter` (with ADR 0045's float first); a wallet
 * submitter sends the same `handleOps` call.
 */
export function submitAddSigner({
  chainId,
  op,
  submitter,
}: {
  chainId: number;
  op: PackedUserOp;
  submitter: Submitter;
}): Promise<UserOpResult> {
  return runUserOp({ chainId, op, sign: async (signed) => signed, submitter });
}
