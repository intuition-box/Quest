import { ExecutionMode, type Delegation } from "@metamask/smart-accounts-kit";
import {
  encodePermissionContexts,
  encodeSingleExecution,
  getDelegationHashOffchain,
} from "@metamask/smart-accounts-kit/utils";
import {
  BaseError,
  encodeFunctionData,
  ExecutionRevertedError,
  isAddressEqual,
  isHex,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  zeroAddress,
} from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import { FRAMEWORK } from "./framework";
import {
  decodeEnforcerTerms,
  encodeQuestVoteArgs,
  type EnforcerTerms,
  type QuestVoteEnforcerConfig,
  type ScheduleWitness,
} from "./quest-vote-enforcer";
import { decodeRevert, revertMessage } from "./revert-messages";
import type { WalletCall } from "./voting-account";

/**
 * A vote redeemed by a delegation account (DA): one `redeemDelegations` the
 * DA runs through a user operation its browser key signs and sends
 * (spec/plan/delegation-account.md, "Chains" and "Vote"; ADRs 0013, 0033).
 * Chains, leaf to root: an own vote is the owner's manager link alone,
 * `[managerLink]`; a carried vote `[delegation, managerLink]`, or
 * `[relay…, delegation, managerLink]` when relayed.
 */

const delegationManagerAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

export type DepositLine = { termId: Hex; assets: bigint; minShares: bigint };

export const stakeOf = (deposits: DepositLine[]) =>
  deposits.reduce((sum, d) => sum + d.assets, 0n);

/** `part` as a percent of `whole`, one decimal, trailing zero dropped; 0 % of an empty whole. */
export function percentOf(part: bigint, whole: bigint): string {
  if (whole === 0n) return "0 %";
  const tenths = (part * 1000n + whole / 2n) / whole;
  const units = tenths / 10n;
  const decimal = tenths % 10n;
  return decimal === 0n ? `${units} %` : `${units}.${decimal} %`;
}

/** A carried voice's stakes: one `depositBatch` credited to its owner's wallet. */
function depositExecution(
  { multivault, curveId }: { multivault: Address; curveId: bigint },
  { wallet, deposits }: { wallet: Address; deposits: DepositLine[] },
): Hex {
  return encodeSingleExecution({
    target: multivault,
    value: stakeOf(deposits),
    callData: encodeFunctionData({
      abi: multivaultV2Abi,
      functionName: "depositBatch",
      args: [
        wallet,
        deposits.map((d) => d.termId),
        deposits.map(() => curveId),
        deposits.map((d) => d.assets),
        deposits.map((d) => d.minShares),
      ],
    }),
  });
}

/** One voice a DA redeems: its chain and the stakes cast for its owner. */
export type VoiceVote = {
  /** Leaf to root: `[managerLink]` for the owner's own vote, `[A → B, managerLink]` for a delegation, `[B → C relay, A → B, managerLink]` for a relayed one. */
  chain: Delegation[];
  /** The voice's owner, the chain's root wallet: receiver of every deposit. */
  wallet: Address;
  deposits: DepositLine[];
};

/** What `QuestVoteEnforcer` needs from the redeemer (ADR 0008). */
export type QuestVoteArgs = {
  config: QuestVoteEnforcerConfig;
  questId: Hex;
  entryOf: (termId: Hex) => Hex | undefined;
  /** The schedule witnesses; left out on an own vote, whose window the enforcer does not check (ADR 0033). */
  startsOn?: ScheduleWitness;
  endsOn?: ScheduleWitness;
};

export type VotesPlan = {
  multivault: Address;
  curveId: bigint;
  voices: VoiceVote[];
  quest: QuestVoteArgs;
};

/** The `QuestVoteEnforcer` terms a link signs, any layout (96, 128 or 160 bytes); null when it carries none that decode. */
export function linkTerms(
  link: Delegation,
  config: QuestVoteEnforcerConfig,
): EnforcerTerms | null {
  const caveat = link.caveats.find((c) =>
    isAddressEqual(c.enforcer, config.enforcer),
  );
  return caveat ? decodeEnforcerTerms(caveat.terms) : null;
}

/** Whether a link is a manager link (VA to DA, ADR 0033): it carries no use flag. */
export const isManagerLink = (
  link: Delegation,
  config: QuestVoteEnforcerConfig,
) => linkTerms(link, config)?.kind === "manager-link";

/**
 * Whether `redeemer` redeeming `chain` is its owner's own vote: the delegation account
 * link alone, redeemed by the DA its terms name. The enforcer then checks no
 * window, no cap and no use flag (ADR 0033); every other chain is a carried,
 * delegated vote, the manager link's cap included.
 */
export function isOwnVote(
  chain: readonly Delegation[],
  redeemer: Address,
  config: QuestVoteEnforcerConfig,
): boolean {
  if (chain.length !== 1) return false;
  const terms = linkTerms(chain[0], config);
  return (
    terms?.kind === "manager-link" &&
    isAddressEqual(terms.manager, redeemer) &&
    isAddressEqual(chain[0].delegate, redeemer)
  );
}

/**
 * Every caveat of a chain with the args this execution needs: the quest, the
 * entries and the schedule witnesses on each `QuestVoteEnforcer` link,
 * nothing on an expiry. Args are not signed, so the delegations stay valid.
 */
function withArgs(
  chain: Delegation[],
  wallet: Address,
  termIds: Hex[],
  quest: QuestVoteArgs,
) {
  return chain.map((link) => ({
    ...link,
    caveats: link.caveats.map((caveat) => {
      if (isAddressEqual(caveat.enforcer, FRAMEWORK.enforcers.timestamp))
        return { ...caveat, args: "0x" as Hex };
      if (!isAddressEqual(quest.config.enforcer, caveat.enforcer)) {
        throw new Error(
          `Caveat ${caveat.enforcer} needs args this vote cannot give: pass the quest of a QuestVoteEnforcer deployment`,
        );
      }
      if (
        !isAddressEqual(
          decodeEnforcerTerms(caveat.terms)?.wallet ?? zeroAddress,
          wallet,
        )
      ) {
        throw new Error(
          `The chain's QuestVoteEnforcer does not name the voice's wallet ${wallet}`,
        );
      }
      const entryIds = termIds.map((termId) => {
        const entryId = quest.entryOf(termId);
        if (!entryId) throw new Error(`No entry known behind term ${termId}`);
        return entryId;
      });
      return {
        ...caveat,
        args: encodeQuestVoteArgs({
          questId: quest.questId,
          entryIds,
          startsOn: quest.startsOn,
          endsOn: quest.endsOn,
        }),
      };
    }),
  }));
}

/**
 * The lowest `capPerQuest` the chain's links sign, the manager link's
 * included (it bounds every delegated execution, ADR 0033); null when none
 * carries `QuestVoteEnforcer`.
 */
export function chainCap(
  chain: readonly Delegation[],
  config: QuestVoteEnforcerConfig,
): bigint | null {
  const caps = chain.flatMap((link) =>
    link.caveats
      .filter((c) => isAddressEqual(c.enforcer, config.enforcer))
      .map((c) => decodeEnforcerTerms(c.terms)?.capPerQuest ?? 0n),
  );
  return caps.length === 0
    ? null
    : caps.reduce((low, cap) => (cap < low ? cap : low));
}

/**
 * A carried voice is one deposit execution, at most the lowest cap of its
 * chain (ADRs 0004, 0005), and shares no delegation with another voice of the
 * call: the use flag of the first would refuse the second. The manager link
 * has no use flag (ADR 0033): two voices of one owner share it freely.
 */
function assertCarried(
  voice: VoiceVote,
  quest: QuestVoteArgs,
  used: Set<string>,
): void {
  const cap = chainCap(voice.chain, quest.config);
  if (cap !== null && stakeOf(voice.deposits) > cap) {
    throw new Error(
      `A carried vote stays within its chain's cap per quest: voice of ${voice.wallet}`,
    );
  }
  for (const link of voice.chain) {
    if (isManagerLink(link, quest.config)) continue;
    const hash = getDelegationHashOffchain(link).toLowerCase();
    if (used.has(hash))
      throw new Error(
        `A delegation is used once per quest: ${hash} appears in two chains`,
      );
    used.add(hash);
  }
}

/**
 * Gas for the DA's call, per chain redeemed: 8 relayed voices, 3 links each,
 * used 4 072 745 gas in one user operation on 13579 (step 4 stress test,
 * 2026-12-08), an own vote ran under 1 500 000. Set rather than estimated (no
 * bundler); the operation asks no fee, so unused gas costs nothing.
 */
const REDEEM_BASE_GAS = 500_000n;
const REDEEM_GAS_PER_CHAIN = 1_000_000n;

/**
 * A DA's redemption. `data` is `redeemDelegations(contexts, modes,
 * executions)`: the DelegationManager call simulated from the DA (`to`), and
 * the DA's user-operation callData as is, since `DeleGatorCore.redeemDelegations`
 * (v1.3.0) has the same selector (`ModeCode` is `bytes32`) and forwards it.
 */
export type RedeemCall = WalletCall & {
  data: Hex;
  redeemer: Address;
  callGasLimit: bigint;
};

/**
 * Builds a DA's vote: one `redeemDelegations`, one chain per voice, each
 * executing on its root voting account and crediting its root wallet. The
 * redeemer is the leaf's delegate of every chain, a DA. A chain that is the
 * redeemer's own manager link alone is the owner's own vote (`isOwnVote`):
 * no cap and no use flag apply; every other chain is a carried vote.
 */
export function buildVotesCall(plan: VotesPlan): RedeemCall {
  const { multivault, curveId, voices, quest } = plan;
  const redeemer = voices[0]?.chain[0]?.delegate;
  const contexts: Delegation[][] = [];
  const executions: Hex[] = [];
  const used = new Set<string>();
  for (const voice of voices) {
    if (voice.chain.length === 0)
      throw new Error("A voice needs a delegation chain");
    if (!redeemer || !isAddressEqual(voice.chain[0].delegate, redeemer)) {
      throw new Error(
        "Every chain of one vote must be redeemed by the same account",
      );
    }
    if (voice.deposits.length === 0) continue;
    if (!isOwnVote(voice.chain, redeemer, quest.config))
      assertCarried(voice, quest, used);
    const termIds = voice.deposits.map((d) => d.termId);
    contexts.push(withArgs(voice.chain, voice.wallet, termIds, quest));
    executions.push(depositExecution({ multivault, curveId }, voice));
  }
  if (executions.length === 0 || !redeemer) throw new Error("Nothing to vote");

  return {
    to: FRAMEWORK.delegationManager,
    value: 0n,
    data: encodeFunctionData({
      abi: delegationManagerAbi,
      functionName: "redeemDelegations",
      args: [
        encodePermissionContexts(contexts),
        executions.map(() => ExecutionMode.SingleDefault),
        executions,
      ],
    }),
    redeemer,
    callGasLimit:
      REDEEM_BASE_GAS + REDEEM_GAS_PER_CHAIN * BigInt(executions.length),
  };
}

/** First revert payload in a viem error chain. */
function revertData(error: unknown): Hex | null {
  let current: unknown = error;
  while (current && typeof current === "object") {
    const data: unknown = "data" in current ? current.data : undefined;
    if (typeof data === "string" && isHex(data) && data.length > 2) return data;
    current = "cause" in current ? current.cause : undefined;
  }
  return null;
}

/**
 * A refusal: `reason` is the decoded revert, for logs and tests; `message`
 * the cause the user reads (`revert-messages.ts`), the reason itself when it
 * speaks for itself.
 */
export type Preflight =
  | { ok: true }
  | { ok: false; reason: string; message: string };

/** The refusal a revert payload stands for. */
export function refusal(data: Hex): Preflight & { ok: false } {
  const reason = decodeRevert(data);
  return { ok: false, reason, message: revertMessage(data) ?? reason };
}

/** Whether a failed call is a revert with no data: the node's `execution reverted` with nothing to decode. */
export function isEmptyRevert(error: unknown): boolean {
  return (
    error instanceof BaseError &&
    revertData(error) === null &&
    error.walk((e) => e instanceof ExecutionRevertedError) !== null
  );
}

/** The refusal of a failed call: its decoded revert, else viem's message. */
export function failedCall(error: unknown): Preflight & { ok: false } {
  const data = revertData(error);
  if (data) return refusal(data);
  const reason =
    error instanceof BaseError
      ? error.shortMessage
      : error instanceof Error
        ? error.message.split("\n")[0]
        : String(error);
  return { ok: false, reason, message: reason };
}

/**
 * Simulates a call with `eth_call` from the wallet: signature checks and
 * every enforcer run, nothing is spent, and a revert comes back with its
 * reason before the wallet is asked to sign.
 */
export async function preflightCall(
  client: Pick<PublicClient, "call">,
  wallet: Address,
  call: WalletCall,
): Promise<Preflight> {
  try {
    await client.call({
      account: wallet,
      to: call.to,
      data: call.data,
      value: call.value,
    });
    return { ok: true };
  } catch (error) {
    return failedCall(error);
  }
}
