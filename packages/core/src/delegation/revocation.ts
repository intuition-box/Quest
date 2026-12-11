import {
  ExecutionMode,
  ROOT_AUTHORITY,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import {
  encodeBatchExecution,
  getDelegationHashOffchain,
  toDelegationStruct,
} from "@metamask/smart-accounts-kit/utils";
import {
  encodeFunctionData,
  isAddressEqual,
  parseAbi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import type { UserOperation } from "viem/account-abstraction";

import { accountAbi, buildAccountUserOp } from "./account-operation";
import { FRAMEWORK, votingEnvironment } from "./framework";
import {
  buildUserOp,
  runUserOp,
  signUserOpWithKey,
  signUserOpWithWallet,
  type PackedUserOp,
  type Submitter,
  type UserOpResult,
} from "./user-operation";
import { preflightCall, type Preflight } from "./vote";
import { deriveVotingAccount, type WalletCall } from "./voting-account";

/**
 * Revocation is native: the delegator calls `DelegationManager.disableDelegation`
 * and every chain holding that delegation is refused from then on. A disabled
 * hash is never re-enabled: this module only disables.
 *
 * With the delegation account (spec/plan/delegation-account.md "Delegate,
 * relay, revoke"), both revocations are user operations calling
 * `DeleGatorCore.disableDelegation` on the delegator account:
 * - `revokeDelegation`: a DA disables a delegation or relay it signed; the
 *   browser key signs and sends, no popup.
 * - `revokeManagerLink` ("revoke everything"): the voting account disables
 *   its manager link; the wallet signs and sends. Every chain through the link
 *   stops, and every delegation naming it as `delegateLink` (ADR 0039).
 *
 * `buildRevokeRelayCall` and `buildRevocationUserOp` serve the pre-manager
 * model (spec/plan/quest-delegation.md, ADRs 0004, 0012) until the hooks
 * switch to the delegation account.
 */

const managerAbi = parseAbi([
  "struct Caveat { address enforcer; bytes terms; bytes args; }",
  "struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }",
  "function disableDelegation(Delegation delegation)",
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);
/** `DeleGatorCore.disableDelegation` (v1.3.0): the account forwards to its DelegationManager. */
const deleGatorAbi = parseAbi([
  "struct Caveat { address enforcer; bytes terms; bytes args; }",
  "struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }",
  "function disableDelegation(Delegation delegation)",
]);
const CALL_GAS_BASE = 50_000n;
const CALL_GAS_PER_DISABLE = 100_000n;
/** The call gas every revocation ran with on 13579 (step 4 stress test, S9 to S14). */
export const DISABLE_CALL_GAS = 300_000n;

/** `DelegationManager.disableDelegation(delegation)`: only the delegator may send it. */
export const disableCalldata = (delegation: Delegation): Hex =>
  encodeFunctionData({
    abi: managerAbi,
    functionName: "disableDelegation",
    args: [toDelegationStruct(delegation)],
  });

function assertDelegator(delegation: Delegation, delegator: Address): void {
  if (!isAddressEqual(delegation.delegator, delegator)) {
    throw new Error(
      `${delegator} is not the delegator of this delegation: the delegation account would revert InvalidDelegator`,
    );
  }
}

const isRoot = (delegation: Delegation): boolean =>
  delegation.authority.toLowerCase() === ROOT_AUTHORITY.toLowerCase();

/** The account's own `disableDelegation`, run through the EntryPoint. */
const accountDisableCalldata = (delegation: Delegation): Hex =>
  encodeFunctionData({
    abi: deleGatorAbi,
    functionName: "disableDelegation",
    args: [toDelegationStruct(delegation)],
  });

/**
 * Simulates the delegation account's disable from `delegator`, then has `sign` sign the
 * account's user operation and `submitter` send it. A refusal comes back with
 * its reason, before anything is signed when the simulation catches it.
 */
async function disableByUserOp(
  client: Pick<PublicClient, "readContract" | "call">,
  {
    chainId,
    delegator,
    delegation,
    sign,
    submitter,
  }: {
    chainId: number;
    delegator: Address;
    delegation: Delegation;
    sign: (op: PackedUserOp) => Promise<PackedUserOp>;
    submitter: Submitter;
  },
): Promise<UserOpResult | (Preflight & { ok: false })> {
  const preflight = await preflightRevocation(client, {
    delegator,
    delegations: [delegation],
  });
  if (!preflight.ok) return preflight;
  const op = await buildUserOp(client, {
    chainId,
    sender: delegator,
    callData: accountDisableCalldata(delegation),
    callGasLimit: DISABLE_CALL_GAS,
  });
  return runUserOp({ chainId, op, sign, submitter });
}

/**
 * A delegation account revokes a delegation or relay it signed: its user
 * operation calls `disableDelegation(delegation)`, the browser key signing.
 * Only that voice stops, with the relays below it.
 * @returns the operation's outcome and `handleOps` hash, or the preflight's refusal.
 */
export async function revokeDelegation(
  client: Pick<PublicClient, "readContract" | "call">,
  {
    chainId,
    manager,
    delegation,
    key,
    submitter,
  }: {
    chainId: number;
    manager: Address;
    delegation: Delegation;
    key: LocalAccount;
    submitter: Submitter;
  },
): Promise<UserOpResult | (Preflight & { ok: false })> {
  votingEnvironment(chainId);
  assertDelegator(delegation, manager);
  return disableByUserOp(client, {
    chainId,
    delegator: manager,
    delegation,
    sign: (op) => signUserOpWithKey(client, key, op),
    submitter,
  });
}

/**
 * "Revoke everything": the wallet's voting account disables its manager link,
 * the wallet signing on the HybridDeleGator domain. Every chain through the
 * link stops, own votes included, and every delegation naming it as
 * `delegateLink` (ADR 0039). The browser key cannot sign it (ADR 0033).
 * @returns the operation's outcome and `handleOps` hash, or the preflight's refusal.
 */
export async function revokeManagerLink(
  client: Pick<PublicClient, "readContract" | "call">,
  {
    chainId,
    link,
    wallet,
    submitter,
  }: {
    chainId: number;
    link: Delegation;
    wallet: WalletClient<Transport, Chain | undefined, Account>;
    submitter: Submitter;
  },
): Promise<UserOpResult | (Preflight & { ok: false })> {
  votingEnvironment(chainId);
  const votingAccount = (
    await deriveVotingAccount(chainId, wallet.account.address)
  ).address;
  assertDelegator(link, votingAccount);
  if (!isRoot(link))
    throw new Error(
      "This delegation is not a manager link: a manager link is a root delegation",
    );
  return disableByUserOp(client, {
    chainId,
    delegator: votingAccount,
    delegation: link,
    sign: (op) =>
      signUserOpWithWallet(wallet, op, {
        chainId,
        accountName: "HybridDeleGator",
      }),
    submitter,
  });
}

/** Whether the DelegationManager refuses every chain holding the delegation `hash`. */
export async function isDisabled(
  client: Pick<PublicClient, "readContract">,
  hash: Hex,
): Promise<boolean> {
  return client.readContract({
    address: FRAMEWORK.delegationManager,
    abi: managerAbi,
    functionName: "disabledDelegations",
    args: [hash],
  });
}

/**
 * The carrier revokes a relay it signed: its wallet calls
 * `disableDelegation` directly. Only that voice leaves the carrier's
 * delegate; the carrier keeps it (ADR 0004).
 */
export function buildRevokeRelayCall({
  carrierWallet,
  relay,
}: {
  carrierWallet: Address;
  relay: Delegation;
}): WalletCall & { data: Hex } {
  if (isRoot(relay)) {
    throw new Error(
      "This delegation is not a relay: a delegation is revoked by its voting account",
    );
  }
  assertDelegator(relay, carrierWallet);
  return {
    to: FRAMEWORK.delegationManager,
    data: disableCalldata(relay),
    value: 0n,
  };
}

/**
 * The unsigned user operation by which `votingAccount` disables
 * `delegations`: one batch execution of `disableDelegation` calls on the
 * DelegationAccount, at the account's EntryPoint nonce (key 0), with zero
 * fees. A batch reverts whole, so every delegation must be the account's own
 * and listed once; `preflightRevocation` catches those already disabled.
 */
export async function buildRevocationUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    votingAccount,
    delegations,
  }: { chainId: number; votingAccount: Address; delegations: Delegation[] },
): Promise<UserOperation<"0.7">> {
  votingEnvironment(chainId);
  if (delegations.length === 0) throw new Error("Nothing to revoke");
  const hashes = new Set<string>();
  for (const delegation of delegations) {
    assertDelegator(delegation, votingAccount);
    const hash = getDelegationHashOffchain(delegation).toLowerCase();
    if (hashes.has(hash))
      throw new Error(
        `Delegation ${hash} is listed twice: the second disable would revert`,
      );
    hashes.add(hash);
  }

  const callData = encodeFunctionData({
    abi: accountAbi,
    functionName: "execute",
    args: [
      ExecutionMode.BatchDefault,
      encodeBatchExecution(
        delegations.map((delegation) => ({
          target: FRAMEWORK.delegationManager,
          value: 0n,
          callData: disableCalldata(delegation),
        })),
      ),
    ],
  });
  const callGasLimit =
    CALL_GAS_BASE + CALL_GAS_PER_DISABLE * BigInt(delegations.length);
  return buildAccountUserOp(client, {
    chainId,
    votingAccount,
    callData,
    callGasLimit,
  });
}

/**
 * Simulates each `disableDelegation` from the delegator (the wallet for a
 * relay, the voting account for a voice) before anything is signed: a
 * delegation already disabled or not the delegator's comes back with its
 * reason. The user operation's own signature is checked on chain only.
 */
export async function preflightRevocation(
  client: Pick<PublicClient, "call">,
  { delegator, delegations }: { delegator: Address; delegations: Delegation[] },
): Promise<Preflight> {
  for (const delegation of delegations) {
    const result = await preflightCall(client, delegator, {
      to: FRAMEWORK.delegationManager,
      data: disableCalldata(delegation),
      value: 0n,
    });
    if (!result.ok) return result;
  }
  return { ok: true };
}
