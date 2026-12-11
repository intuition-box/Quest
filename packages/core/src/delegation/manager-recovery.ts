import { ExecutionMode, type Delegation } from "@metamask/smart-accounts-kit";
import {
  encodeBatchExecution,
  getDelegationHashOffchain,
} from "@metamask/smart-accounts-kit/utils";
import {
  encodeFunctionData,
  hashTypedData,
  isAddressEqual,
  parseAbi,
  recoverAddress,
  size,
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
  multiSigDeleGatorAbi,
  readManagerState,
  removeSignerCallData,
  replaceSignerCallData,
  type DelegationAccount,
} from "./delegation-account";
import { expiryOf } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  createManagerKey,
  signDelegationWithKey,
  type ManagerKey,
} from "./manager-key";
import {
  deleteManagerKey,
  loadManagerKey,
  loadPendingManagerKey,
  promotePendingManagerKey,
  savePendingManagerKey,
  type KeyStorage,
} from "./manager-key-store";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import { delegationTypedData, type SignedDelegation } from "./signing";
import {
  buildUserOp,
  floatCovers,
  HANDLE_OPS_OVERHEAD,
  PRE_VERIFICATION_GAS,
  runUserOp,
  signUserOpWithWallet,
  VERIFICATION_GAS,
  type PackedUserOp,
  type Submitter,
  type UserOpResult,
} from "./user-operation";

/**
 * A lost browser key (ADR 0051): the browser storage was cleared or the user
 * changed device, and the wallet is still a signer of its delegation account.
 * The wallet replaces the old key by a new one in the same DA (or adds the new
 * one when the old is unknown), with a user operation it signs; the new key
 * re-signs, with no popup, the delegations and relays the old one had signed,
 * each with its own salt, so its hash and the relays below it stay.
 *
 * The new key waits in the store's pending slot from its creation (before the
 * wallet sends it its float) until the operation succeeds; only then does it
 * become the key in use.
 *
 * The manager link is kept: this module never builds, signs, enables or
 * disables a delegation on the DelegationManager. A DA a key took over (the
 * wallet removed) is ADR 0036's path, only reported here.
 */

export type RecoveryContext = {
  config: QuestVoteEnforcerConfig;
  /** The DA's code and signers, the manager link's signature and liveness. */
  client: Pick<PublicClient, "getCode" | "readContract" | "verifyTypedData">;
  /** Where this browser keeps its delegation account key. */
  keys: KeyStorage;
  /** The wallet's published manager links, as `activeManager` reads them. */
  links: ManagerLinkReader;
};

export type RecoveryState =
  /** The browser holds a key the DA counts a signer: nothing to recover. */
  | { kind: "healthy"; manager: DelegationAccount; key: Address }
  /** No key in this browser's store; the DA exists and the wallet still signs for it. */
  | { kind: "no-key"; manager: DelegationAccount }
  /** The browser's stored key is not a signer of the DA (removed, or never added). */
  | { kind: "key-not-signer"; manager: DelegationAccount; storedKey: Address }
  /** An earlier recovery's pending key is already a signer (its operation landed, the promotion did not): promote it, no new operation. */
  | { kind: "pending-key-signer"; manager: DelegationAccount; key: ManagerKey }
  /** The DA exists and the wallet is no longer its signer: ADR 0036's move to a new DA, not handled here. */
  | { kind: "taken-over"; manager: DelegationAccount }
  /** No live manager link, or its DA not deployed: the setup (account-setup.ts) finishes it, not a recovery. */
  | { kind: "not-set-up"; manager: DelegationAccount }
  /** Two or more live manager links: no DA is picked until the tie is settled (`activeManager`, ADR 0048). */
  | { kind: "ambiguous-manager-link" };

/** A state the key replacement applies to. */
export type RecoverableState = Extract<
  RecoveryState,
  { kind: "no-key" | "key-not-signer" }
>;

/** A browser that holds a key the DA counts a signer: it may declare other keys lost (ADR 0081). */
export type HealthyState = Extract<RecoveryState, { kind: "healthy" }>;

/** Where the wallet's recovery stands; which other keys to remove is the user's pick (`listManagerKeys`, ADR 0055). */
export async function detectRecovery(
  ctx: RecoveryContext,
  wallet: Address,
): Promise<RecoveryState> {
  const [active, stored, pending] = await Promise.all([
    activeManager(
      { config: ctx.config, client: ctx.client, links: ctx.links },
      wallet,
    ),
    loadManagerKey(ctx.config.chainId, wallet, ctx.keys),
    loadPendingManagerKey(ctx.config.chainId, wallet, ctx.keys),
  ]);
  if (active.kind === "ambiguous") return { kind: "ambiguous-manager-link" };
  const { manager } = active;
  if (active.kind === "default") return { kind: "not-set-up", manager };

  const state = await readManagerState(ctx.client, {
    dm: manager.address,
    wallet,
    key: stored?.address,
  });
  if (!state.deployed) return { kind: "not-set-up", manager };
  if (!state.walletIsSigner) return { kind: "taken-over", manager };
  if (stored && state.keyIsSigner)
    return { kind: "healthy", manager, key: stored.address };
  if (pending) {
    const { keyIsSigner } = await readManagerState(ctx.client, {
      dm: manager.address,
      wallet,
      key: pending.address,
    });
    if (keyIsSigner)
      return { kind: "pending-key-signer", manager, key: pending };
  }
  if (stored)
    return { kind: "key-not-signer", manager, storedKey: stored.address };
  return { kind: "no-key", manager };
}

/** One of the DA's browser keys, as the recovery lists them for the user to pick (ADR 0055). */
export type ListedKey = {
  address: Address;
  /** The key this browser holds. */
  thisDevice: boolean;
  /** The block of the `AddedSigner` or `ReplacedSigner` that made it a signer; null when not read. */
  addedAt: bigint | null;
};

/**
 * The DA's signers less the wallet (`getSigners`), the one this browser
 * holds marked. With `fromBlock` (the DA's deployment block, or the
 * enforcer's), each key's date is read from the DA's signer events in one
 * `getLogs`; without it, or when the RPC refuses the range, dates are null.
 */
export async function listManagerKeys(
  client: Pick<PublicClient, "readContract" | "getLogs">,
  dm: DelegationAccount,
  {
    thisDeviceKey,
    fromBlock,
  }: { thisDeviceKey?: Address; fromBlock?: bigint } = {},
): Promise<ListedKey[]> {
  const [signers, added] = await Promise.all([
    client.readContract({
      address: dm.address,
      abi: multiSigDeleGatorAbi,
      functionName: "getSigners",
    }),
    fromBlock === undefined
      ? Promise.resolve(new Map<string, bigint>())
      : addedBlocks(client, dm.address, fromBlock),
  ]);
  return signers
    .filter((signer) => !isAddressEqual(signer, dm.wallet))
    .map((address) => ({
      address,
      thisDevice: !!thisDeviceKey && isAddressEqual(address, thisDeviceKey),
      addedAt: added.get(address.toLowerCase()) ?? null,
    }));
}

const signerEvents = multiSigDeleGatorAbi.filter(
  (item) =>
    item.type === "event" &&
    (item.name === "AddedSigner" || item.name === "ReplacedSigner"),
);

/** The latest block at which each address became a signer, lowercased; empty when the logs cannot be read. */
async function addedBlocks(
  client: Pick<PublicClient, "getLogs">,
  dm: Address,
  fromBlock: bigint,
): Promise<Map<string, bigint>> {
  const blocks = new Map<string, bigint>();
  const logs = await client
    .getLogs({
      address: dm,
      events: signerEvents,
      fromBlock,
      toBlock: "latest",
    })
    .catch(() => null);
  // a refused range only loses the dates: the list itself comes from getSigners
  for (const log of logs ?? []) {
    if (log.blockNumber === null) continue;
    const signer =
      log.eventName === "AddedSigner"
        ? log.args.signer
        : log.eventName === "ReplacedSigner"
          ? log.args.newSigner
          : undefined;
    if (signer) blocks.set(signer.toLowerCase(), log.blockNumber);
  }
  return blocks;
}

export type KeyReplacement = {
  /**
   * `add-signer`: the new key alone; `replace-and-remove`: one batch replacing
   * the first picked key and removing the others; `remove`: keys declared lost
   * from a browser that keeps its own (ADR 0081).
   */
  kind: "add-signer" | "replace-and-remove" | "remove";
  /** The DA's user operation callData. */
  callData: Hex;
  /** The keys the operation removes, in order. */
  removed: Address[];
};

/**
 * The new key of a recovery: the pending one an interrupted recovery left
 * (it may already hold its float), else a new key kept in the pending slot
 * before anything is sent to it.
 */
export async function prepareNewKey(
  chainId: number,
  wallet: Address,
  keys: KeyStorage,
): Promise<ManagerKey> {
  const pending = await loadPendingManagerKey(chainId, wallet, keys);
  if (pending) return pending;
  const key = createManagerKey();
  await savePendingManagerKey(chainId, wallet, key, keys);
  return key;
}

/** `DeleGatorCore.execute(ModeCode, bytes)` v1.3.0: `onlyEntryPoint`, each call made by the DA itself. */
const executeAbi = parseAbi([
  "function execute(bytes32 _mode, bytes _executionCalldata) payable",
]);

/**
 * The DA's call that adds `newKey` and removes the keys the user picked (ADR
 * 0055), in one operation the wallet signs. With nothing picked it is
 * `addSigner(new)`. Otherwise it is one batch execution (`execute` in batch
 * mode, every call to the DA itself, so the signer functions'
 * `onlyEntryPointOrSelf` passes): `replaceSigner(first, new)`, then
 * `removeSigner` of each other. The new key is in before anything is removed,
 * and the wallet is never removed, so the DA always keeps the wallet and the
 * new key. A batch reverts whole.
 */
export function planKeyReplacement(
  state: RecoverableState,
  newKey: Address,
  remove: readonly Address[] = [],
): KeyReplacement {
  const dm = state.manager;
  const seen = new Set<string>();
  for (const key of remove) {
    if (isAddressEqual(key, dm.wallet))
      throw new Error(
        "The wallet is never removed from its delegation account",
      );
    if (isAddressEqual(key, newKey))
      throw new Error("The new key cannot be one of the keys removed");
    if (seen.has(key.toLowerCase())) throw new Error(`${key} is picked twice`);
    seen.add(key.toLowerCase());
  }
  if (remove.length > MAX_SIGNERS)
    throw new Error(
      `A delegation account holds at most ${MAX_SIGNERS} signers`,
    );
  const [first, ...others] = remove;
  if (!first)
    return {
      kind: "add-signer",
      callData: addSignerCallData(newKey),
      removed: [],
    };
  const calls = [
    replaceSignerCallData(first, newKey),
    ...others.map(removeSignerCallData),
  ];
  const callData = encodeFunctionData({
    abi: executeAbi,
    functionName: "execute",
    args: [
      ExecutionMode.BatchDefault,
      encodeBatchExecution(
        calls.map((data) => ({
          target: dm.address,
          value: 0n,
          callData: data,
        })),
      ),
    ],
  });
  return { kind: "replace-and-remove", callData, removed: [...remove] };
}

/**
 * The DA's call that removes keys declared lost (ADR 0081), from a browser
 * whose own key stays: `removeSigner(key)` for one, else one batch execution of
 * `removeSigner` calls to the DA itself. The wallet and this browser's key are
 * never removed, so the DA keeps both.
 */
export function planKeyRemoval(
  state: HealthyState,
  remove: readonly Address[],
): KeyReplacement {
  const dm = state.manager;
  if (remove.length === 0) throw new Error("No key is picked to remove");
  const seen = new Set<string>();
  for (const key of remove) {
    if (isAddressEqual(key, dm.wallet))
      throw new Error(
        "The wallet is never removed from its delegation account",
      );
    if (isAddressEqual(key, state.key))
      throw new Error(
        "This browser’s own key is not declared lost from this browser",
      );
    if (seen.has(key.toLowerCase())) throw new Error(`${key} is picked twice`);
    seen.add(key.toLowerCase());
  }
  if (remove.length > MAX_SIGNERS)
    throw new Error(
      `A delegation account holds at most ${MAX_SIGNERS} signers`,
    );
  if (remove.length === 1)
    return {
      kind: "remove",
      callData: removeSignerCallData(remove[0]),
      removed: [...remove],
    };
  const callData = encodeFunctionData({
    abi: executeAbi,
    functionName: "execute",
    args: [
      ExecutionMode.BatchDefault,
      encodeBatchExecution(
        remove.map((key) => ({
          target: dm.address,
          value: 0n,
          callData: removeSignerCallData(key),
        })),
      ),
    ],
  });
  return { kind: "remove", callData, removed: [...remove] };
}

/** `MultiSigDeleGator.MAX_NUMBER_OF_SIGNERS` (v1.3.0): bounds the picked list. */
const MAX_SIGNERS = 30;

/** Call gas of the first signer change, as `addSigner` ran on 13579 (step 4 stress test), then of each further removal. */
const SIGNER_CHANGE_CALL_GAS = 300_000n;
const REMOVAL_CALL_GAS = 100_000n;

/** Call gas of the replacement's operation. */
function callGasOf(replacement: KeyReplacement): bigint {
  const further = BigInt(Math.max(replacement.removed.length - 1, 0));
  return SIGNER_CHANGE_CALL_GAS + REMOVAL_CALL_GAS * further;
}

/** The DA's unsigned operation for the replacement; the DA exists, so no initCode. */
export function buildKeyReplacementUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    manager,
    replacement,
  }: {
    chainId: number;
    manager: DelegationAccount;
    replacement: KeyReplacement;
  },
): Promise<PackedUserOp> {
  return buildUserOp(client, {
    chainId,
    sender: manager.address,
    callData: replacement.callData,
    callGasLimit: callGasOf(replacement),
  });
}

/** Gas of the replacement's `handleOps` transaction, what the new key's float must cover when it submits. */
export function keyReplacementGas(replacement: KeyReplacement): bigint {
  return (
    VERIFICATION_GAS +
    callGasOf(replacement) +
    PRE_VERIFICATION_GAS +
    HANDLE_OPS_OVERHEAD
  );
}

export type RecoveryResult =
  | { ok: true; hash: Hex }
  /** The operation failed or was refused: no key is saved, the stored one is untouched. */
  | { ok: false; reason: string; message: string; hash?: Hex }
  /** The new key is a signer on chain but its promotion failed: it stays pending, and `detectRecovery` reports `pending-key-signer`. */
  | {
      ok: false;
      reason: "key-not-saved";
      message: string;
      hash: Hex;
      key: ManagerKey;
    };

/**
 * Runs the replacement: the wallet signs the DA's user operation (EIP-712 on
 * the MultiSigDeleGator domain), `submitter` sends `handleOps`, and the new
 * key, which must be the pending one (`prepareNewKey`), is promoted to the key
 * in use only once the operation succeeded: an interrupted recovery never
 * leaves a key in use that is not a signer, and resumes with the same key.
 *
 * The submitter is the wallet, or the new key once it holds its float (ADR
 * 0045's float first: the wallet sends the float before this call, and the
 * key submits). A key submitter is checked to cover the gas before the wallet
 * is asked to sign.
 */
export async function recoverKey({
  ctx,
  client,
  wallet,
  state,
  newKey,
  remove = [],
  submitter,
}: {
  ctx: Pick<RecoveryContext, "config" | "keys">;
  client: Pick<
    PublicClient,
    "readContract" | "estimateFeesPerGas" | "getBalance"
  >;
  wallet: WalletClient<Transport, Chain | undefined, Account>;
  state: RecoverableState;
  newKey: ManagerKey;
  /** The keys the user picked to remove (`listManagerKeys`); none by default. */
  remove?: readonly Address[];
  submitter: Submitter;
}): Promise<RecoveryResult> {
  const { chainId } = ctx.config;
  const owner = state.manager.wallet;
  const pending = await loadPendingManagerKey(chainId, owner, ctx.keys);
  if (!pending || !isAddressEqual(pending.address, newKey.address)) {
    return {
      ok: false,
      reason: "key-not-pending",
      message: "The new key is not the pending one: prepare it first",
    };
  }
  const replacement = planKeyReplacement(state, newKey.address, remove);
  const notSigners = await Promise.all(
    remove.map(async (key) =>
      (await client.readContract({
        address: state.manager.address,
        abi: multiSigDeleGatorAbi,
        functionName: "isSigner",
        args: [key],
      }))
        ? null
        : key,
    ),
  );
  const notSigner = notSigners.find((key) => key !== null);
  // the batch would revert NotASigner whole: said before the wallet signs
  if (notSigner)
    return {
      ok: false,
      reason: "not-a-signer",
      message: `${notSigner} is not a key of this delegation account`,
    };
  if (isAddressEqual(submitter.address, newKey.address)) {
    const float = await floatCovers(client, {
      key: newKey.address,
      gas: keyReplacementGas(replacement),
    });
    if (!float.ok) {
      return {
        ok: false,
        reason: "float-too-low",
        message: `The new key holds ${float.have} wei; it needs ${float.need}`,
      };
    }
  }
  const op = await buildKeyReplacementUserOp(client, {
    chainId,
    manager: state.manager,
    replacement,
  });
  const result: UserOpResult = await runUserOp({
    chainId,
    op,
    sign: (unsigned) =>
      signUserOpWithWallet(wallet, unsigned, {
        chainId,
        accountName: "MultiSigDeleGator",
      }),
    submitter,
  });
  if (!result.ok) return result;
  try {
    await promotePendingManagerKey(chainId, owner, newKey, ctx.keys);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: "key-not-saved",
      message: `The new key is a signer but was not kept: ${cause}`,
      hash: result.hash,
      key: newKey,
    };
  }
  return { ok: true, hash: result.hash };
}

export type RemovalResult =
  | { ok: true; hash: Hex }
  | { ok: false; reason: string; message: string; hash?: Hex };

/**
 * Declares other devices' keys lost (ADR 0081): the wallet signs the DA's
 * operation removing them, this browser's key submits it from its float. What
 * the removed keys signed is void from then on; `planResign` lists it for this
 * browser's key to re-sign. Nothing is stored or promoted: this browser's key
 * stays the key in use.
 */
export async function removeLostKeys({
  config,
  client,
  wallet,
  state,
  remove,
  submitter,
}: {
  config: QuestVoteEnforcerConfig;
  client: Pick<
    PublicClient,
    "readContract" | "estimateFeesPerGas" | "getBalance"
  >;
  wallet: WalletClient<Transport, Chain | undefined, Account>;
  state: HealthyState;
  remove: readonly Address[];
  /** This browser's key, which pays the gas. */
  submitter: Submitter;
}): Promise<RemovalResult> {
  const removal = planKeyRemoval(state, remove);
  const held = await Promise.all(
    remove.map((key) =>
      client.readContract({
        address: state.manager.address,
        abi: multiSigDeleGatorAbi,
        functionName: "isSigner",
        args: [key],
      }),
    ),
  );
  const notSigner = remove.find((_, i) => !held[i]);
  // removeSigner would revert NotASigner: said before the wallet signs
  if (notSigner)
    return {
      ok: false,
      reason: "not-a-signer",
      message: `${notSigner} is not a key of this delegation account`,
    };
  const float = await floatCovers(client, {
    key: submitter.address,
    gas: keyReplacementGas(removal),
  });
  if (!float.ok) {
    return {
      ok: false,
      reason: "float-too-low",
      message: `This browser’s key holds ${float.have} wei; it needs ${float.need}. Top up its gas first.`,
    };
  }
  const op = await buildKeyReplacementUserOp(client, {
    chainId: config.chainId,
    manager: state.manager,
    replacement: removal,
  });
  return runUserOp({
    chainId: config.chainId,
    op,
    sign: (unsigned) =>
      signUserOpWithWallet(wallet, unsigned, {
        chainId: config.chainId,
        accountName: "MultiSigDeleGator",
      }),
    submitter,
  });
}

/**
 * Adds the member's agent key as a signer of the DA (ADR 0105): the wallet
 * signs the DA's `addSigner(agent)`, this browser's key submits it. From then
 * on the agent signs for the DA as a browser key does: delegations, relays
 * and votes. The agent is removed as a lost key is (`removeLostKeys`).
 */
export async function addAgentSigner({
  config,
  client,
  wallet,
  state,
  agent,
  submitter,
}: {
  config: QuestVoteEnforcerConfig;
  client: Pick<
    PublicClient,
    "readContract" | "estimateFeesPerGas" | "getBalance" | "getCode"
  >;
  wallet: WalletClient<Transport, Chain | undefined, Account>;
  state: HealthyState;
  agent: Address;
  /** This browser's key, which pays the gas. */
  submitter: Submitter;
}): Promise<RemovalResult> {
  const dm = state.manager;
  if (isAddressEqual(agent, dm.wallet))
    return {
      ok: false,
      reason: "agent-is-wallet",
      message:
        "The agent key is your wallet: it already signs for this account",
    };
  const [signers, code] = await Promise.all([
    client.readContract({
      address: dm.address,
      abi: multiSigDeleGatorAbi,
      functionName: "getSigners",
    }),
    client.getCode({ address: agent }),
  ]);
  if (signers.some((signer) => isAddressEqual(signer, agent)))
    return {
      ok: false,
      reason: "already-a-signer",
      message: "Your agent already signs for this delegation account",
    };
  // addSigner would revert InvalidSignerAddress: a signer is a plain key
  if (code && code !== "0x")
    return {
      ok: false,
      reason: "agent-has-code",
      message:
        "The agent key is a smart account: only a plain key can sign for a delegation account",
    };
  if (signers.length >= MAX_SIGNERS)
    return {
      ok: false,
      reason: "too-many-signers",
      message: `A delegation account holds at most ${MAX_SIGNERS} signers`,
    };
  const addition: KeyReplacement = {
    kind: "add-signer",
    callData: addSignerCallData(agent),
    removed: [],
  };
  const float = await floatCovers(client, {
    key: submitter.address,
    gas: keyReplacementGas(addition),
  });
  if (!float.ok) {
    return {
      ok: false,
      reason: "float-too-low",
      message: `This browser’s key holds ${float.have} wei; it needs ${float.need}. Top up its gas first.`,
    };
  }
  const op = await buildKeyReplacementUserOp(client, {
    chainId: config.chainId,
    manager: dm,
    replacement: addition,
  });
  return runUserOp({
    chainId: config.chainId,
    op,
    sign: (unsigned) =>
      signUserOpWithWallet(wallet, unsigned, {
        chainId: config.chainId,
        accountName: "MultiSigDeleGator",
      }),
    submitter,
  });
}

export type OwnKeyRemovalResult =
  /** Removed and forgotten; `returned` is the gas sent back to the wallet, null when too little was left to send. */
  | { ok: true; hash: Hex; returned: { amount: bigint; hash: Hex } | null }
  /** Refused or failed: the key stays stored, and stays a signer unless `hash` names the removal. */
  | { ok: false; reason: string; message: string; hash?: Hex };

/** A plain transfer's gas. */
const TRANSFER_GAS = 21_000n;

/**
 * Sends what a key holds back to the wallet (ADRs 0083, 0085): the key signs
 * a plain transfer itself, no wallet popup. The submitter prices the transfer
 * itself: two transfers' worth stays behind, so a fee that moved does not make
 * it fail. Null when too little is left to send; throws when the transfer fails.
 */
export async function returnKeyGas({
  client,
  to,
  submitter,
}: {
  client: Pick<PublicClient, "estimateFeesPerGas" | "getBalance">;
  /** The wallet. */
  to: Address;
  /** The key whose gas goes back. */
  submitter: Submitter;
}): Promise<{ amount: bigint; hash: Hex } | null> {
  const [{ maxFeePerGas }, left] = await Promise.all([
    client.estimateFeesPerGas(),
    client.getBalance({ address: submitter.address }),
  ]);
  const amount = left - 2n * TRANSFER_GAS * maxFeePerGas;
  if (amount <= 0n) return null;
  const { hash, receipt } = await submitter.send({
    to,
    data: "0x",
    value: amount,
    gas: TRANSFER_GAS,
  });
  if (receipt.status !== "success")
    throw new Error(`the transfer ${hash} reverted`);
  return { amount, hash };
}

/**
 * Removes this browser's own key (ADR 0083): the wallet signs the DA's
 * operation calling `removeSigner(key)`, the key submits it and pays its gas,
 * then sends what it has left back to the wallet, and is forgotten. The removal
 * runs first because the key pays for it. If the gas cannot go back, the key
 * stays stored so its gas is not stranded.
 */
export async function removeOwnKey({
  config,
  client,
  wallet,
  state,
  key,
  keys,
  submitter,
}: {
  config: QuestVoteEnforcerConfig;
  client: Pick<
    PublicClient,
    "readContract" | "estimateFeesPerGas" | "getBalance"
  >;
  wallet: WalletClient<Transport, Chain | undefined, Account>;
  state: HealthyState;
  /** This browser's key, the one `state.key` names. */
  key: ManagerKey;
  keys: KeyStorage;
  /** This browser's key, which pays the gas and sends the rest back. */
  submitter: Submitter;
}): Promise<OwnKeyRemovalResult> {
  if (!isAddressEqual(key.address, state.key))
    throw new Error("The key to remove is not this browser’s key");
  const removal: KeyReplacement = {
    kind: "remove",
    callData: removeSignerCallData(key.address),
    removed: [key.address],
  };
  const float = await floatCovers(client, {
    key: key.address,
    gas: keyReplacementGas(removal),
  });
  if (!float.ok) {
    return {
      ok: false,
      reason: "float-too-low",
      message: `This browser’s key holds ${float.have} wei; it needs ${float.need}. Top up its gas first.`,
    };
  }
  const op = await buildKeyReplacementUserOp(client, {
    chainId: config.chainId,
    manager: state.manager,
    replacement: removal,
  });
  const removed = await runUserOp({
    chainId: config.chainId,
    op,
    sign: (unsigned) =>
      signUserOpWithWallet(wallet, unsigned, {
        chainId: config.chainId,
        accountName: "MultiSigDeleGator",
      }),
    submitter,
  });
  if (!removed.ok) return removed;

  const owner = state.manager.wallet;
  let returned: { amount: bigint; hash: Hex } | null;
  try {
    returned = await returnKeyGas({ client, to: owner, submitter });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: "gas-not-returned",
      message: `The key was removed, but its gas did not go back to your wallet (${cause}); it is kept in this browser`,
      hash: removed.hash,
    };
  }
  await deleteManagerKey(config.chainId, owner, keys);
  return { ok: true, hash: removed.hash, returned };
}

export type ResignContext = {
  config: QuestVoteEnforcerConfig;
  /** The DA's ERC-1271 answer, the DelegationManager's disabled set, the latest block's time. */
  client: Pick<PublicClient, "readContract" | "getBlock">;
};

export type ResignSkip = {
  hash: Hex;
  reason:
    /** Its delegator is not this DA: not the key's to re-sign. */
    | "other-delegator"
    /** Its `TimestampEnforcer` expiry has passed. */
    | "expired"
    /** Disabled on the DelegationManager: the delegator meant it dead. */
    | "disabled"
    /** The DA still accepts its signature (signed by a key still a signer): nothing to redo. */
    | "still-valid";
};

export type ResignPlan = {
  /** Each void delegation and its unsigned copy: every field kept, salt included, so the hash is the same. */
  replacements: { old: SignedDelegation; unsigned: Delegation }[];
  skipped: ResignSkip[];
};

const ERC1271_MAGIC = "0x1626ba7e";

const readAbi = parseAbi([
  "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/**
 * The delegations and relays to re-sign after a key replacement (ADR 0051):
 * those `manager` gave whose signature it no longer accepts (ERC-1271), skipping
 * the expired and the disabled ones. Each copy keeps every field, the salt
 * included, and drops only the signature: the hash is unchanged, so the relays
 * other DAs built below it (their authority) stay valid, and only the new
 * signature differs. The old signature is void once its key is no longer a
 * signer; nothing is disabled.
 *
 * Hashes are recomputed from the delegations, never read from their `hash` field.
 */
export async function planResign(
  ctx: ResignContext,
  {
    manager,
    signed,
  }: { manager: Address; signed: readonly SignedDelegation[] },
): Promise<ResignPlan> {
  const { timestamp: now } = await ctx.client.getBlock({ blockTag: "latest" });
  const checked = await Promise.all(
    signed.map(
      async (
        old,
      ): Promise<{
        old: SignedDelegation;
        skip: ResignSkip["reason"] | null;
        hash: Hex;
      }> => {
        const hash = getDelegationHashOffchain(old);
        if (!isAddressEqual(old.delegator, manager))
          return { old, hash, skip: "other-delegator" };
        const expiry = expiryOf(old);
        if (expiry !== null && now >= expiry)
          return { old, hash, skip: "expired" };
        const [disabled, valid] = await Promise.all([
          ctx.client.readContract({
            address: FRAMEWORK.delegationManager,
            abi: readAbi,
            functionName: "disabledDelegations",
            args: [hash],
          }),
          signatureAccepted(ctx, old),
        ]);
        if (disabled) return { old, hash, skip: "disabled" };
        return { old, hash, skip: valid ? "still-valid" : null };
      },
    ),
  );
  const plan: ResignPlan = { replacements: [], skipped: [] };
  for (const { old, hash, skip } of checked) {
    if (skip) plan.skipped.push({ hash, reason: skip });
    else plan.replacements.push({ old, unsigned: unsignedCopy(old) });
  }
  return plan;
}

/** The new key signs each copy (raw digest, no popup), for the publisher to share. */
export function runResign(
  key: Pick<ManagerKey, "privateKey">,
  chainId: number,
  plan: Pick<ResignPlan, "replacements">,
): Promise<SignedDelegation[]> {
  return Promise.all(
    plan.replacements.map(({ unsigned }) =>
      signDelegationWithKey(key, unsigned, chainId),
    ),
  );
}

function unsignedCopy(old: SignedDelegation): Delegation {
  const { hash: _hash, ...delegation } = old;
  return {
    ...delegation,
    caveats: delegation.caveats.map((c) => ({ ...c })),
    signature: "0x",
  };
}

/**
 * The key whose signature a delegation carries, or null when it is not one
 * key's signature (a delegation account with a threshold of one takes exactly one). A
 * delegation stays valid as long as this key is a signer of its delegator.
 */
export async function signerOf(
  delegation: SignedDelegation,
  chainId: number,
): Promise<Address | null> {
  if (size(delegation.signature) !== 65) return null;
  return recoverAddress({
    hash: hashTypedData(delegationTypedData(delegation, chainId)),
    signature: delegation.signature,
  }).catch(() => null);
}

/** Whether the delegator DA accepts the delegation's signature now; a revert is a refusal. */
async function signatureAccepted(
  ctx: ResignContext,
  delegation: SignedDelegation,
): Promise<boolean> {
  const answer = await ctx.client
    .readContract({
      address: delegation.delegator,
      abi: readAbi,
      functionName: "isValidSignature",
      args: [
        hashTypedData(delegationTypedData(delegation, ctx.config.chainId)),
        delegation.signature,
      ],
    })
    .catch(() => null);
  return answer?.toLowerCase() === ERC1271_MAGIC;
}
