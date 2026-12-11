import {
  ExecutionMode,
  Implementation,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import {
  encodeBatchExecution,
  getCounterfactualAccountData,
} from "@metamask/smart-accounts-kit/utils";
import {
  concatHex,
  encodeFunctionData,
  isAddressEqual,
  keccak256,
  parseAbi,
  stringToHex,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";

import { accountAbi } from "./account-operation";
import { FRAMEWORK, votingEnvironment } from "./framework";
import { disableCalldata } from "./revocation";
import {
  buildUserOp,
  signUserOpWithWallet,
  type PackedUserOp,
} from "./user-operation";
import type { WalletCall } from "./voting-account";

/**
 * The agent account (ADR 0101): a `HybridDeleGator` owned by the member's
 * wallet, with no passkey. It holds nothing. The wallet's ceilings name it as
 * delegate, and it gives the agent key its agent links, so the wallet changes
 * the agent's limits with a signature MetaMask accepts: the delegator of an
 * agent link is this account, not the wallet.
 *
 * It is not a `MultiSigDeleGator` like the delegation account: that contract
 * refuses a signer that has code, and a wallet upgraded with EIP-7702 has
 * code. No browser key and no agent key ever signs for it: a signer could
 * pass the ceiling on at its full width.
 */

/**
 * Its CREATE2 salt, apart from the voting account's (the same contract, the
 * same owner). The agent skill derives the same address from the same string.
 */
export const AGENT_ACCOUNT_SALT: Hex = keccak256(
  stringToHex("quest.agent-delegation-account.v1"),
);

export interface AgentAccount {
  wallet: Address;
  address: Address;
  /** `SimpleFactory.deploy(initCode, salt)`, which anyone may send. */
  factoryData: Hex;
}

/** Counterfactual agent account of `wallet`: its address before any code exists. */
export async function deriveAgentAccount(
  chainId: number,
  wallet: Address,
): Promise<AgentAccount> {
  const env = votingEnvironment(chainId);
  const { address, factoryData } = await getCounterfactualAccountData({
    factory: env.SimpleFactory,
    implementations: env.implementations,
    implementation: Implementation.Hybrid,
    // the wallet as owner, no passkey
    deployParams: [wallet, [], [], []],
    deploySalt: AGENT_ACCOUNT_SALT,
  });
  return { wallet, address, factoryData };
}

/** Deploys the agent account through the SimpleFactory; the wallet or a browser key sends it. */
export function buildDeployAgentAccountCall(
  account: AgentAccount,
): WalletCall & { data: Hex } {
  return { to: FRAMEWORK.simpleFactory, data: account.factoryData, value: 0n };
}

const hybridAbi = parseAbi([
  "function owner() view returns (address)",
  "function getKeyIdHashesCount() view returns (uint256)",
]);

export type AgentAccountState =
  | { deployed: false }
  | {
      deployed: true;
      /** False when the wallet is not its owner or a passkey signs for it too: its agent links are then not the wallet's alone. */
      isWalletOnly: boolean;
    };

/** Whether the agent account exists, and whether the wallet alone signs for it. */
export async function readAgentAccountState(
  client: Pick<PublicClient, "getCode" | "readContract">,
  account: AgentAccount,
): Promise<AgentAccountState> {
  const code = await client.getCode({ address: account.address });
  if (!code || code === "0x") return { deployed: false };
  const [owner, passkeys] = await Promise.all([
    client.readContract({
      address: account.address,
      abi: hybridAbi,
      functionName: "owner",
    }),
    client.readContract({
      address: account.address,
      abi: hybridAbi,
      functionName: "getKeyIdHashesCount",
    }),
  ]);
  return {
    deployed: true,
    isWalletOnly: isAddressEqual(owner, account.wallet) && passkeys === 0n,
  };
}

const CALL_GAS_BASE = 50_000n;
const CALL_GAS_PER_DISABLE = 100_000n;
/** Verification gas when the EntryPoint deploys the account first, the margin the delegation account uses (ADR 0045). */
const DEPLOY_VERIFICATION_GAS = 1_000_000n;

/**
 * The agent account's unsigned operation that disables `links`, the agent
 * links it gave: one batch of `disableDelegation` calls. With `withInitCode`
 * the EntryPoint deploys the account first.
 */
export function buildDisableAgentLinksUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    account,
    links,
    withInitCode,
  }: {
    chainId: number;
    account: AgentAccount;
    links: readonly Delegation[];
    withInitCode: boolean;
  },
): Promise<PackedUserOp> {
  if (links.length === 0) throw new Error("No agent link to disable");
  for (const link of links) {
    if (!isAddressEqual(link.delegator, account.address))
      throw new Error(
        `${account.address} did not give this delegation: only its delegator disables it`,
      );
  }
  return buildUserOp(client, {
    chainId,
    sender: account.address,
    callData: encodeFunctionData({
      abi: accountAbi,
      functionName: "execute",
      args: [
        ExecutionMode.BatchDefault,
        encodeBatchExecution(
          links.map((link) => ({
            target: FRAMEWORK.delegationManager,
            value: 0n,
            callData: disableCalldata(link),
          })),
        ),
      ],
    }),
    callGasLimit: CALL_GAS_BASE + CALL_GAS_PER_DISABLE * BigInt(links.length),
    ...(withInitCode
      ? {
          initCode: concatHex([FRAMEWORK.simpleFactory, account.factoryData]),
          verificationGasLimit: DEPLOY_VERIFICATION_GAS,
        }
      : {}),
  });
}

/** The wallet, the agent account's owner, signs its operation. */
export function signAgentAccountUserOp(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  op: PackedUserOp,
  chainId: number,
): Promise<PackedUserOp> {
  return signUserOpWithWallet(wallet, op, {
    chainId,
    accountName: "HybridDeleGator",
  });
}

/**
 * The wallet disables a ceiling it signed: it is the delegator, so it calls
 * the DelegationManager itself. Every agent link under that ceiling stops.
 */
export function buildDisableCeilingCall(
  ceiling: Delegation,
  wallet: Address,
): WalletCall & { data: Hex } {
  if (!isAddressEqual(ceiling.delegator, wallet))
    throw new Error(`${wallet} did not sign this ceiling`);
  return {
    to: FRAMEWORK.delegationManager,
    data: disableCalldata(ceiling),
    value: 0n,
  };
}
