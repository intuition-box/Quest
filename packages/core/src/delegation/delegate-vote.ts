import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  getAddress,
  isAddressEqual,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import {
  isBlocked,
  readCounterStakes,
  readSides,
  type CounterStake,
  type Side,
} from "./counter-stake";
import { windowStatus, type DelegationWindow } from "./delegation-window";
import { expiryOf, validAfterOf } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  readUsedFlags,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { simulateRedemption } from "./redemption";
import {
  buildVotesCall,
  chainCap,
  isManagerLink,
  linkTerms,
  type DepositLine,
  type RedeemCall,
  type VoiceVote,
} from "./vote";

export type { CounterStake } from "./counter-stake";

/**
 * A delegate's vote for the voices it carries (spec/plan/quest-delegation.md
 * "The delegate's vote in the app", ADRs 0012, 0013): every delegation
 * still usable on the quest, in one `redeemDelegations` its delegation
 * account runs (spec/plan/delegation-account.md, "Vote"), each with the
 * delegate's own split scaled down, keeping the percentages, to its chain's
 * cap and to its voting account's balance. A voice with a line under the
 * vault's minimum deposit is left out whole, its split never altered
 * (ADR 0026). The delegate's own vote is a
 * separate transaction from its wallet, as every owner's is. The delegate
 * cannot leave a usable delegation out; every other one comes back with the
 * reason. No voice deposits on the side of an entry opposite its owner's
 * position: the vault would revert the whole call (ADR 0013).
 */

/** One line of a split: TRUST staked on a term. */
export type SplitLine = { termId: Hex; assets: bigint };

/**
 * A chain the delegate carries, verified (`verifyChain`): leaf to root, the
 * delegate's DA as the leaf's delegate, the owner's manager link at the root.
 */
export type CarriedChain = { chain: Delegation[]; owner: Address };

export type NotCastReason =
  /** The chain's root is the delegate's own voice: it votes that one itself. */
  | "own-voice"
  /** No timestamp schedule held by an admin: delegates cannot vote on this quest. */
  | "unscheduled"
  | "window-not-open"
  | "window-closed"
  /**
   * A link was disabled by its delegator, or the manager link a link names
   * as its delegate's was disabled (`DelegateLinkDisabled`, ADR 0039).
   */
  | "revoked"
  /** A link's `TimestampEnforcer` expiry has passed. */
  | "expired"
  | "not-yet-valid"
  /** A link's domain does not hold this quest. */
  | "out-of-domain"
  /** A link was already used on this quest, by this delegate or another (ADR 0004). */
  | "used"
  /** A link is already in another chain of this vote: its flag would refuse the second. */
  | "shares-a-delegation"
  /** The delegate's own vote stakes nothing to repeat. */
  | "no-split"
  /** The owner's voting account has no TRUST left for this vote. */
  | "empty-balance"
  /** The owner holds the other side of every entry the split stakes (ADR 0013). */
  | "holds-other-side"
  /** A line, scaled to the cap and the budget, is under the vault's minimum deposit (ADR 0026). */
  | "below-minimum"
  /**
   * The owner withdrew its voting account's approval on the MultiVault: the
   * simulated call reverts `MultiVault_SenderNotApproved` with this voice
   * (PR #21 review, finding 2).
   */
  | "not-approved";

/** Every reason but the minimum deposit's, which carries the minimum. */
type PlainReason = Exclude<NotCastReason, "below-minimum">;

export type NotCast =
  | { owner: Address; delegationHash: Hex; reason: PlainReason }
  /** `minDeposit`: the vault's minimum the line was checked against, read live. */
  | {
      owner: Address;
      delegationHash: Hex;
      reason: "below-minimum";
      minDeposit: bigint;
    };

export type CarriedCast = {
  owner: Address;
  chain: Delegation[];
  /** The amounts deposited for the owner, to show before signing. */
  deposits: DepositLine[];
  /** Whether the delegate's split was scaled down for this vote. */
  scaled: boolean;
  /** The lowest cap per quest of the chain's links. */
  cap: bigint;
  /** The owner's voting account balance before this vote. */
  balance: bigint;
};

export type DelegateVoteInput = {
  config: QuestVoteEnforcerConfig;
  /** The delegate's wallet; its DA, the leaf's delegate of every chain, redeems them. */
  wallet: Address;
  slippageBps: bigint;
  /** The delegate's own split, repeated on each carried vote. */
  deposits: SplitLine[];
  questId: Hex;
  /** The entry behind each term id (`readEntryWitness`). */
  entryOf: (termId: Hex) => Hex | undefined;
  window: DelegationWindow;
  /** Unix seconds, ideally the latest block's. */
  now: bigint;
  carried: readonly CarriedChain[];
  /**
   * Deposits that run before the carried ones in the same call, the
   * carrier's own lines (ADR 0059): the carried floors are read after them.
   */
  landedBefore?: readonly DepositLine[];
};

export type DelegateVote = {
  /** The DA's redemption; null when no carried voice is cast. */
  call: RedeemCall | null;
  /** The vault's default curve, read live: every line of the vote uses it. */
  curveId: bigint;
  casts: CarriedCast[];
  notCast: NotCast[];
  /** Every carried deposit left out for a position on the other side. */
  dropped: CounterStake[];
};

/**
 * The split under `bound`: unchanged when it fits, else every line scaled by
 * `bound / total`, rounding down, so the percentages hold and the total never
 * passes the bound. A line that rounds to nothing is dropped.
 */
export function scaleSplit(
  split: readonly SplitLine[],
  bound: bigint,
): { deposits: SplitLine[]; scaled: boolean } {
  const total = split.reduce((sum, line) => sum + line.assets, 0n);
  if (total <= bound) return { deposits: [...split], scaled: false };
  const deposits = split
    .map((line) => ({
      termId: line.termId,
      assets: (line.assets * bound) / total,
    }))
    .filter((line) => line.assets > 0n);
  return { deposits, scaled: true };
}

const managerAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/** `call`, when the client has it, simulates the plan's redemption from the DA (PR #21 review, finding 2). */
type Reads = Pick<PublicClient, "readContract" | "getBalance"> &
  Partial<Pick<PublicClient, "call">>;

const rootOf = (chain: readonly Delegation[]) => chain[chain.length - 1];

const hashOf = (link: Delegation) =>
  getDelegationHashOffchain(link).toLowerCase() as Hex; // lowercasing keeps hex

/** Every link's hash, leaf to root, lowercased. */
const hashesOf = (chain: readonly Delegation[]) => chain.map(hashOf);

/** The hashes of the links that carry a use flag: every one but the manager link (ADR 0033). */
const flaggedOf = (
  config: QuestVoteEnforcerConfig,
  chain: readonly Delegation[],
) => chain.filter((link) => !isManagerLink(link, config)).map(hashOf);

/** The delegate links the chain's links name (ADR 0039), zero left out. */
function delegateLinksOf(
  config: QuestVoteEnforcerConfig,
  chain: readonly Delegation[],
): Hex[] {
  return chain.flatMap((link) => {
    const terms = linkTerms(link, config);
    return terms?.kind === "linked" && BigInt(terms.delegateLink) !== 0n
      ? [terms.delegateLink]
      : [];
  });
}

/**
 * Whether `questId` is in the link's domain: the collection (depth 0) or the
 * quest itself (depth 1). No other domain passes, as in the enforcer: anyone
 * can create `(quest, best of, domain)` (spec ADR 0031).
 */
function inDomain(
  config: QuestVoteEnforcerConfig,
  questId: Hex,
  link: Delegation,
): boolean {
  const domainId = linkTerms(link, config)?.domainId.toLowerCase();
  return (
    domainId === config.collectionId.toLowerCase() ||
    domainId === questId.toLowerCase()
  );
}

/** The first reason a chain cannot be used on the quest now, from chain state; null when it can. */
async function chainState(
  client: Reads,
  input: DelegateVoteInput,
  chain: readonly Delegation[],
): Promise<PlainReason | null> {
  const { config, questId, now } = input;
  const hashes = flaggedOf(config, chain);
  const [disabled, used] = await Promise.all([
    Promise.all(
      [...hashesOf(chain), ...delegateLinksOf(config, chain)].map((hash) =>
        client.readContract({
          address: FRAMEWORK.delegationManager,
          abi: managerAbi,
          functionName: "disabledDelegations",
          args: [hash],
        }),
      ),
    ),
    readUsedFlags(client, { config, questId, hashes }),
  ]);
  if (disabled.some(Boolean)) return "revoked";
  // TimestampEnforcer: valid while after < now < before (delegation-framework v1.3.0)
  const expired = (link: Delegation) => {
    const before = expiryOf(link);
    return before !== null && now >= before;
  };
  const early = (link: Delegation) => {
    const after = validAfterOf(link);
    return after !== null && now <= after;
  };
  if (chain.some(expired)) return "expired";
  if (chain.some(early)) return "not-yet-valid";
  if (!chain.every((link) => inDomain(config, questId, link)))
    return "out-of-domain";
  if (hashes.some((hash) => used[hash])) return "used";
  return null;
}

/**
 * Plans the delegate's vote for the voices it carries: reads the default
 * curve and each carried chain's state, gives each usable chain the
 * delegate's split scaled to its cap and to what its voting account holds
 * (shared between two delegations of one owner), and builds the one call that
 * votes them all. Plan it after the delegate's own direct vote has landed:
 * the previews then include it.
 *
 * Every voice deposits on the same terms in one call, one after the other, so
 * a carried line's slippage floor is the shares it gets after the deposits
 * before it: the curve's shares for those assets,
 * `preview(before + assets) - preview(before)`, lowered by the entry fee each
 * earlier deposit leaves in the vault, which raises the share price by at most
 * `(den - protocol) / (den - entry - protocol)` per deposit.
 *
 * With a client that can `call`, the redemption is simulated from the DA: an
 * owner whose voting account the vault refuses as not approved is left out
 * (`not-approved`) and the rest planned again, so one withdrawn approval does
 * not block every other voice (PR #21 review, finding 2).
 */
export async function planDelegateVote(
  client: Reads,
  input: DelegateVoteInput,
): Promise<DelegateVote> {
  const call = client.call;
  if (!call) return planOnce(client, input);
  const simulator = { call, getBalance: client.getBalance };
  const refused: NotCast[] = [];
  let carried = [...input.carried];
  // each round leaves out at least one owner, so it ends within one round per carried chain
  for (;;) {
    const plan = await planOnce(client, { ...input, carried });
    const withRefused = { ...plan, notCast: [...plan.notCast, ...refused] };
    if (!plan.call || !(await refusesApproval(simulator, plan.call)))
      return withRefused;
    // the revert names no voice: each cast is simulated alone, as the first deposit of its own call
    const unapproved: CarriedCast[] = [];
    for (const cast of plan.casts) {
      const alone = await planOnce(client, {
        ...input,
        carried: [{ chain: cast.chain, owner: cast.owner }],
      });
      if (alone.call && (await refusesApproval(simulator, alone.call)))
        unapproved.push(cast);
    }
    // the batch fails for a reason no single voice shows: the cast's own simulation reports it
    if (unapproved.length === 0) return withRefused;
    for (const cast of unapproved)
      refused.push({
        owner: cast.owner,
        delegationHash: getDelegationHashOffchain(cast.chain[0]),
        reason: "not-approved",
      });
    carried = carried.filter(
      (c) => !unapproved.some((u) => u.chain === c.chain),
    );
  }
}

/** Whether the DA's redemption reverts with the vault's `MultiVault_SenderNotApproved`. */
async function refusesApproval(
  client: Pick<PublicClient, "call" | "getBalance">,
  call: RedeemCall,
): Promise<boolean> {
  const simulated = await simulateRedemption(client, call);
  return !simulated.ok && simulated.reason === "MultiVault_SenderNotApproved";
}

/** One plan of the carried chains as given, unsimulated. */
async function planOnce(
  client: Reads,
  input: DelegateVoteInput,
): Promise<DelegateVote> {
  const {
    config,
    wallet,
    slippageBps,
    deposits,
    questId,
    entryOf,
    window,
    now,
    carried,
  } = input;
  const multivault = config.multivault;
  const vault = { address: multivault, abi: multivaultV2Abi } as const;
  const { defaultCurveId: curveId } = await client.readContract({
    ...vault,
    functionName: "getBondingCurveConfig",
  });
  const sides =
    deposits.length > 0
      ? await readSides(client, {
          config,
          questId,
          entryOf,
          termIds: deposits.map((d) => d.termId),
        })
      : new Map<string, Side>();
  const splitTerms = deposits.map((d) => d.termId);
  const dropped: CounterStake[] = [];
  const stakesOf = new Map<Address, CounterStake[]>();

  const status = windowStatus(window, now);
  const closed: PlainReason | null =
    status === "unscheduled"
      ? "unscheduled"
      : status === "not-open"
        ? "window-not-open"
        : status === "closed"
          ? "window-closed"
          : null;

  const notCast: NotCast[] = [];
  const usable: Array<
    CarriedChain & { cap: bigint; blocked: CounterStake[]; hashes: Hex[] }
  > = [];
  for (const carriedChain of carried) {
    const { chain } = carriedChain;
    const owner = getAddress(carriedChain.owner);
    const hashes = flaggedOf(config, chain);
    let reason: PlainReason | null = isAddressEqual(owner, wallet)
      ? "own-voice"
      : (closed ??
        (await chainState(client, input, chain)) ??
        (deposits.length === 0 ? "no-split" : null));
    let blocked: CounterStake[] = [];
    if (!reason) {
      if (!stakesOf.has(owner)) {
        const stakes = await readCounterStakes(client, {
          multivault,
          curveId,
          sides,
          owner,
          terms: splitTerms,
        });
        stakesOf.set(owner, stakes);
        dropped.push(...stakes);
      }
      blocked = stakesOf.get(owner) ?? [];
      // every line blocked: the voice stays out of the call and its delegation unused
      if (splitTerms.every((termId) => isBlocked(blocked, termId)))
        reason = "holds-other-side";
    }
    if (reason) {
      notCast.push({
        owner,
        delegationHash: getDelegationHashOffchain(chain[0]),
        reason,
      });
      continue;
    }
    usable.push({
      chain,
      owner,
      cap: chainCap(chain, config) ?? 0n,
      blocked,
      hashes,
    });
  }

  const casts: CarriedCast[] = [];
  if (usable.length > 0) {
    const [fees, { feeDenominator, minDeposit }] = await Promise.all([
      client.readContract({ ...vault, functionName: "getVaultFees" }),
      client.readContract({ ...vault, functionName: "getGeneralConfig" }),
    ]);
    const retained = feeDenominator - fees.entryFee - fees.protocolFee;
    const kept = feeDenominator - fees.protocolFee;
    const afterFees = (shares: bigint, earlier: number) => {
      let out = shares;
      for (let i = 0; i < earlier; i++) out = (out * retained) / kept;
      return out;
    };
    const floor = (shares: bigint) =>
      (shares * (10_000n - slippageBps)) / 10_000n;
    const preview = async (termId: Hex, assets: bigint) => {
      if (assets === 0n) return 0n;
      const [shares] = await client.readContract({
        ...vault,
        functionName: "previewDeposit",
        args: [termId, curveId, assets],
      });
      return shares;
    };
    // TRUST deposited on each term earlier in the call, and by how many deposits
    const landed = new Map<string, { assets: bigint; deposits: number }>();
    const land = (termId: Hex, assets: bigint) => {
      const key = termId.toLowerCase();
      const prior = landed.get(key) ?? { assets: 0n, deposits: 0 };
      landed.set(key, {
        assets: prior.assets + assets,
        deposits: prior.deposits + 1,
      });
      return prior;
    };
    for (const line of input.landedBefore ?? []) land(line.termId, line.assets);

    // what each voting account still holds for this vote, shared by its owner's delegations
    const left = new Map<Address, bigint>();
    // the flagged links of the chains cast so far: a chain left out consumes none (PR #21 review, finding 6)
    const consumed = new Set<Hex>();
    for (const { chain, owner, cap, blocked, hashes } of usable) {
      if (hashes.some((hash) => consumed.has(hash))) {
        notCast.push({
          owner,
          delegationHash: getDelegationHashOffchain(chain[0]),
          reason: "shares-a-delegation",
        });
        continue;
      }
      const account = getAddress(rootOf(chain).delegator);
      if (!left.has(account))
        left.set(account, await client.getBalance({ address: account }));
      const balance = left.get(account) ?? 0n;
      const bound = cap < balance ? cap : balance;
      // scaled as the whole split, then the blocked lines left out: their share stays unspent (ADR 0013)
      const scaledSplit = scaleSplit(deposits, bound);
      const split = {
        ...scaledSplit,
        deposits: scaledSplit.deposits.filter(
          (line) => !isBlocked(blocked, line.termId),
        ),
      };
      if (split.deposits.length === 0) {
        notCast.push({
          owner,
          delegationHash: getDelegationHashOffchain(chain[0]),
          reason: "empty-balance",
        });
        continue;
      }
      // every line still cast, a line scaled to nothing included, at least the minimum: the vault
      // refuses `assets < minDeposit` and the whole call with it; the split is never altered (ADR 0026)
      const scaledTo = (termId: Hex) =>
        scaledSplit.deposits.find((line) => line.termId === termId)?.assets ??
        0n;
      if (
        deposits.some(
          (line) =>
            !isBlocked(blocked, line.termId) &&
            scaledTo(line.termId) < minDeposit,
        )
      ) {
        notCast.push({
          owner,
          delegationHash: getDelegationHashOffchain(chain[0]),
          reason: "below-minimum",
          minDeposit,
        });
        continue;
      }
      const lines: DepositLine[] = [];
      for (const line of split.deposits) {
        const before = land(line.termId, line.assets);
        const shares =
          (await preview(line.termId, before.assets + line.assets)) -
          (await preview(line.termId, before.assets));
        lines.push({
          ...line,
          minShares: floor(afterFees(shares, before.deposits)),
        });
      }
      const stake = lines.reduce((sum, l) => sum + l.assets, 0n);
      left.set(account, balance - stake);
      hashes.forEach((hash) => consumed.add(hash));
      casts.push({
        owner,
        chain,
        deposits: lines,
        scaled: split.scaled,
        cap,
        balance,
      });
    }
  }

  const voices: VoiceVote[] = casts.map((c) => ({
    chain: c.chain,
    wallet: c.owner,
    deposits: c.deposits,
  }));
  // casts exist only inside an open window, so the window is scheduled whenever there is a call
  const call =
    voices.length > 0 && window.kind === "scheduled"
      ? buildVotesCall({
          multivault,
          curveId,
          voices,
          quest: {
            config,
            questId,
            entryOf,
            startsOn: window.startsOn,
            endsOn: window.endsOn,
          },
        })
      : null;
  return {
    call,
    curveId,
    casts,
    notCast,
    dropped,
  };
}
