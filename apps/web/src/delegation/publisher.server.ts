import type { ChainFault } from "@intuition-box/core/delegation/chain-verification";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import {
  accountLinkTriples,
  decodeManagerPublication,
  decodePublication,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  prepareManagerPublication,
  preparePublication,
  resolveDelegatesTo,
  signsForDelegator,
  type ManagerPublication,
  type ManagerPublicationFault,
  type PublishPart,
  type PublishPlan,
} from "@intuition-box/core/delegation/publication";
import {
  checkPublication,
  checkPublicationThroughManager,
  publicationSigner,
  type PublicationFault,
  type PublishedContext,
} from "@intuition-box/core/delegation/published-delegations";
import {
  decodeEnforcerTerms,
  type AccountPredicates,
} from "@intuition-box/core/delegation/quest-vote-enforcer";
import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { createRequire } from "node:module";
import {
  encodeFunctionData,
  formatEther,
  getAddress,
  isAddressEqual,
  isHex,
  parseAbi,
  parseEther,
  serializeTransaction,
  size,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { z } from "zod";

import { pinThing } from "@/intuition/pin.server";
import { publicClient } from "@/intuition/viem.server";

/**
 * The Quest publisher (ADR 0027): the server shares signed delegations and
 * relays on the graph with its own wallet, so the owner only signs. Its key
 * stays in an Open Wallet Standard vault; the server holds an OWS API key
 * scoped to that wallet and to the Intuition chain, never the key itself.
 *
 * - QUEST_PUBLISHER_WALLET: the OWS wallet's name (testnet: trust-testing-account11)
 * - QUEST_PUBLISHER_OWS_TOKEN: the OWS API key's token, scoped to that wallet
 * - OWS_VAULT_PATH: optional, the vault's folder (default ~/.ows)
 *
 * It publishes only what it verified on chain, holds a small position on each
 * triple it creates (what "it stands behind it" means to the readers), and
 * withdraws that position once the delegation is disabled.
 */

type Ows = {
  getWallet(
    name: string,
    vaultPath?: string | null,
  ): {
    id: string;
    name: string;
    accounts: Array<{ chainId: string; address: string }>;
  };
  signAndSend(
    wallet: string,
    chain: string,
    txHex: string,
    passphrase?: string | null,
    index?: number | null,
    rpcUrl?: string | null,
    vaultPath?: string | null,
  ): { txHash: string };
};

export class PublisherError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Below this balance the publisher refuses: the app falls back to the owner's wallet. */
const MIN_BALANCE = parseEther("0.05");

const CAIP2 = `eip155:${INTUITION.chain.id}`;

/** The OWS bindings, loaded on first use: a native module the browser bundle never sees. */
let ows: Ows | null = null;
function loadOws(): Ows {
  ows ??= createRequire(import.meta.url)("@open-wallet-standard/core") as Ows;
  return ows;
}

/** The deployment this server publishes for, and the wallet the manifest names as its publisher. */
function deployment() {
  const d = loadQuestVoteEnforcer(INTUITION.chain.id, INTUITION.multivault);
  if (d.kind !== "deployed")
    throw new PublisherError(
      "QuestVoteEnforcer is not deployed on this network.",
      503,
    );
  if (!d.publisher)
    throw new PublisherError("This network has no Quest publisher.", 503);
  return { config: d.config, publisher: d.publisher, predicates: d.predicates };
}

type Signer = {
  wallet: string;
  token: string | null;
  vaultPath: string | null;
  address: Address;
};

/** The OWS wallet the server signs with: configured, and the one the manifest names. */
function signer(publisher: Address): Signer {
  const wallet = process.env.QUEST_PUBLISHER_WALLET;
  if (!wallet)
    throw new PublisherError(
      "The Quest publisher is not configured on this server.",
      503,
    );
  const vaultPath = process.env.OWS_VAULT_PATH || null;
  let info: ReturnType<Ows["getWallet"]>;
  try {
    info = loadOws().getWallet(wallet, vaultPath);
  } catch (e) {
    console.error(
      "[publisher] OWS wallet unavailable",
      e instanceof Error ? e.message : e,
    );
    throw new PublisherError(
      "The Quest publisher’s wallet is unavailable.",
      503,
    );
  }
  const account = info.accounts.find((a) => a.chainId.startsWith("eip155:"));
  if (!account || getAddress(account.address) !== getAddress(publisher)) {
    console.error(
      "[publisher] the OWS wallet is not the manifest’s publisher",
      account?.address,
      publisher,
    );
    throw new PublisherError(
      "The Quest publisher’s wallet does not match this deployment.",
      503,
    );
  }
  return {
    wallet,
    token: process.env.QUEST_PUBLISHER_OWS_TOKEN || null,
    vaultPath,
    address: getAddress(account.address),
  };
}

/** One transaction at a time: the wallet's nonces stay in order across requests. */
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

type Call = { to: Address; data?: Hex; value: bigint };

/** Signs `call` through OWS, broadcasts it and waits for its receipt; throws on a revert. */
function send(s: Signer, call: Call): Promise<Hex> {
  return serialized(async () => {
    const [nonce, gas, fees] = await Promise.all([
      publicClient.getTransactionCount({
        address: s.address,
        blockTag: "pending",
      }),
      publicClient.estimateGas({ account: s.address, ...call }),
      publicClient.estimateFeesPerGas(),
    ]);
    const tx = serializeTransaction({
      chainId: INTUITION.chain.id,
      type: "eip1559",
      ...call,
      nonce,
      gas: (gas * 12n) / 10n,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    });
    const rpc = INTUITION.chain.rpcUrls.default.http[0];
    const { txHash } = loadOws().signAndSend(
      s.wallet,
      CAIP2,
      tx,
      s.token,
      null,
      rpc,
      s.vaultPath,
    );
    const hash = txHash as Hex;
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success")
      throw new PublisherError(
        `The publisher’s transaction ${hash} reverted.`,
        502,
      );
    return hash;
  });
}

async function readContext(publisher: Address): Promise<PublishedContext> {
  const { config, predicates } = deployment();
  const predicate = await resolveDelegatesTo((q, v) => gqlRequest(q, v));
  if (predicate.kind === "predicate-missing") {
    throw new PublisherError(
      `No “${predicate.label}” predicate on this network: delegations cannot be published yet.`,
      503,
    );
  }
  return {
    gql: (q, v) => gqlRequest(q, v),
    client: publicClient,
    config,
    predicateId: predicate.predicateId,
    managerPredicateId: predicates.hasDelegationManagerId,
    publisher,
  };
}

const FAULT_TEXT: Record<PublicationFault["kind"], string> = {
  unreadable: "it is not a Quest delegation",
  "other-chain": "it was signed for another chain",
  "delegate-mismatch": "its delegate does not match",
  "not-published-by-signer": "it was not signed by this wallet",
  withdrawn: "it was withdrawn",
  "parent-missing": "the delegation it passes on is not published",
  chain: "it does not verify on chain (signature, voting account, or revoked)",
};

/** Publications per wallet per hour: each one costs the publisher an atom and a triple. */
const RATE = { max: 40, windowMs: 60 * 60_000 };
const recent = new Map<string, number[]>();
/** Counts one publication for `wallet`; false when it already reached the hour's limit. */
function withinRate(wallet: Address): boolean {
  const now = Date.now();
  const times = (recent.get(wallet) ?? []).filter(
    (t) => now - t < RATE.windowMs,
  );
  if (times.length >= RATE.max) return false;
  recent.set(wallet, [...times, now]);
  return true;
}
function rateLimit(wallet: Address) {
  if (!withinRate(wallet))
    throw new PublisherError(
      "Too many publications from this wallet: try again later.",
      429,
    );
}

export type PublishedTx = {
  part: PublishPart["kind"] | "stake" | "account-links";
  hash: Hex;
};

export type PublishResult = {
  publisher: Address;
  tripleId: Hex;
  /** What had to be created: null atoms and false triple when they were already on Intuition. */
  atoms: Array<"delegation" | "account"> | null;
  triple: boolean;
  transactions: PublishedTx[];
};

/**
 * Publishes the version-1 (wallet model) delegation or relay a wallet sends: decoded, signed by
 * `requester` (the cookie's wallet, a rate-limit key, not a proof), verified
 * on chain with its published parents, then pinned and created with the
 * publisher's wallet, which keeps a position on the triple. An existing
 * triple the publisher holds nothing on gets that position.
 */
/**
 * @deprecated TODO(2026-12-08, Wieedze): removed when the hooks switch in step 5 (ADR 0047); use `publishThroughManager`.
 */
export async function publishDelegation(
  payload: string,
  requester: Address,
): Promise<PublishResult> {
  const { publisher } = deployment();
  const s = signer(publisher);
  const publication = decodePublication(payload);
  if (!publication) throw new PublisherError("Not a Quest delegation.", 400);
  const ctx = await readContext(s.address);
  const signedBy = publicationSigner(ctx, publication);
  if (!signedBy || signedBy !== getAddress(requester)) {
    throw new PublisherError(
      "Only the wallet that signed a delegation can ask for its publication.",
      403,
    );
  }
  const check = await checkPublication(ctx, publication);
  if (!check.ok)
    throw new PublisherError(
      `Not published: ${FAULT_TEXT[check.fault.kind]}.`,
      422,
    );
  rateLimit(signedBy);

  const balance = await publicClient.getBalance({ address: s.address });
  if (balance < MIN_BALANCE) {
    console.error("[publisher] low balance", formatEther(balance));
    throw new PublisherError("The Quest publisher is out of funds.", 503);
  }

  const vault = {
    address: ctx.config.multivault,
    abi: multivaultV2Abi,
  } as const;
  const [{ minDeposit }, { defaultCurveId }] = await Promise.all([
    publicClient.readContract({ ...vault, functionName: "getGeneralConfig" }),
    publicClient.readContract({
      ...vault,
      functionName: "getBondingCurveConfig",
    }),
  ]);
  const plan = await preparePublication({
    client: publicClient,
    pin: pinThing,
    multivault: ctx.config.multivault,
    predicateId: ctx.predicateId,
    publication,
    stake: minDeposit,
  });
  if (plan.kind === "pin-failed")
    throw new PublisherError(
      `Could not pin the delegation: ${plan.reason}`,
      502,
    );

  const transactions: PublishedTx[] = [];
  for (const [i, call] of plan.calls.entries()) {
    transactions.push({ part: plan.parts[i].kind, hash: await send(s, call) });
  }
  const triple = plan.parts.some((p) => p.kind === "triple");
  if (!triple) {
    // someone else created it: the publisher still stands behind it with a position of its own
    const shares = await publicClient.readContract({
      ...vault,
      functionName: "getShares",
      args: [s.address, plan.tripleId, defaultCurveId],
    });
    if (shares === 0n) {
      const data = encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "deposit",
        args: [s.address, plan.tripleId, defaultCurveId, 0n],
      });
      transactions.push({
        part: "stake",
        hash: await send(s, {
          to: ctx.config.multivault,
          data,
          value: minDeposit,
        }),
      });
    }
  }
  const atoms = plan.parts.find((p) => p.kind === "atoms");
  return {
    publisher: s.address,
    tripleId: plan.tripleId,
    atoms: atoms?.kind === "atoms" ? atoms.atoms : null,
    triple,
    transactions,
  };
}

/**
 * Why the Quest publisher refuses a version-2 publication: final, shown to the
 * user as is (ADR 0027). Being unavailable (not configured, out of funds,
 * down) is a `PublisherError` instead: the app then falls back to the signer.
 */
export type PublishRefusal =
  /** Not a version-2 Quest payload; a version-1 payload included (ADR 0047). */
  | { kind: "unreadable" }
  /** The account asking is not a signer of the delegator DM, nor the wallet for its manager link (plan, "Reading and attribution"). */
  | { kind: "not-a-signer"; account: Address }
  /** The payload says what the signed delegation is not (`checkManagerPublication`). */
  | { kind: "publication"; fault: ManagerPublicationFault }
  /** A delegation whose owner's manager link, or a relay whose parent, is not published. */
  | { kind: "parent-missing" }
  /** The rebuilt chain does not verify on chain (`verifyManagerChain`). */
  | { kind: "chain"; fault: ChainFault }
  /** A manager link on a chain whose manifest names no `has delegation manager` predicate yet (ADR 0053). */
  | { kind: "predicate-missing"; label: string }
  | { kind: "rate-limited" };

const REFUSAL_STATUS: Record<PublishRefusal["kind"], number> = {
  unreadable: 400,
  "not-a-signer": 403,
  publication: 422,
  "parent-missing": 422,
  chain: 422,
  "predicate-missing": 422,
  "rate-limited": 429,
};

const PUBLICATION_FAULT_TEXT: Record<ManagerPublicationFault["kind"], string> =
  {
    "other-chain": "it was signed for another chain",
    terms: "its terms are not this deployment’s Quest terms",
    "manager-link": "it is not a valid manager link for this wallet",
    "not-the-owner": "it does not name its owner’s wallet",
    "delegate-not-a-manager":
      "its delegate is not a delegation manager of the wallet it names",
    "delegator-not-a-manager":
      "its delegator is not a delegation manager of the wallet that signs",
    "bad-signature": "its signature is not accepted by the delegation manager",
  };

function refusalText(refusal: PublishRefusal): string {
  switch (refusal.kind) {
    case "unreadable":
      return "Not published: it is not a Quest delegation of the current format.";
    case "not-a-signer":
      return "Only a signer of the delegation manager that signed it can ask for its publication.";
    case "publication":
      return `Not published: ${PUBLICATION_FAULT_TEXT[refusal.fault.kind]}.`;
    case "parent-missing":
      return "Not published: the manager link or delegation it stands on is not published.";
    case "chain":
      return `Not published: it does not verify on chain (${refusal.fault.kind}).`;
    case "predicate-missing":
      return `Not published: no “${refusal.label}” predicate on this network yet.`;
    case "rate-limited":
      return "Too many publications from this wallet: try again later.";
  }
}

export type ManagerPublishResult = PublishResult & {
  /** The account-link triples written with a manager link (`(wallet, has voting account, VA)`), when the manifest names their predicate. */
  accountLinks: PublishedTx[];
};

export type ManagerPublishOutcome =
  | { ok: true; result: ManagerPublishResult }
  | { ok: false; refusal: PublishRefusal; message: string; status: number };

const refuse = (refusal: PublishRefusal): ManagerPublishOutcome => ({
  ok: false,
  refusal,
  message: refusalText(refusal),
  status: REFUSAL_STATUS[refusal.kind],
});

/** The `has delegation manager` predicate's label, for the refusal; its term id comes from the manifest (ADR 0053). */
const HAS_DELEGATION_MANAGER_LABEL = "has delegation manager";

/** Sends a publishing plan's calls, then stands behind an existing triple it holds nothing on (ADR 0027). */
async function sendPlan(
  s: Signer,
  multivault: Address,
  plan: Extract<PublishPlan, { kind: "ready" }>,
  stake: bigint,
  curveId: bigint,
): Promise<PublishedTx[]> {
  const transactions: PublishedTx[] = [];
  for (const [i, call] of plan.calls.entries()) {
    transactions.push({ part: plan.parts[i].kind, hash: await send(s, call) });
  }
  if (!plan.parts.some((p) => p.kind === "triple")) {
    // someone else created it: the publisher still stands behind it with a position of its own
    const vault = { address: multivault, abi: multivaultV2Abi } as const;
    const shares = await publicClient.readContract({
      ...vault,
      functionName: "getShares",
      args: [s.address, plan.tripleId, curveId],
    });
    if (shares === 0n) {
      const data = encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "deposit",
        args: [s.address, plan.tripleId, curveId, 0n],
      });
      transactions.push({
        part: "stake",
        hash: await send(s, { to: multivault, data, value: stake }),
      });
    }
  }
  return transactions;
}

/** `(wallet, has voting account, VA)` for a published manager link, when the manifest names the predicate; nothing otherwise. */
async function sendAccountLinks(
  s: Signer,
  multivault: Address,
  predicates: AccountPredicates,
  link: ManagerPublication,
  stake: bigint,
): Promise<PublishedTx[]> {
  // the manager link's delegator is the owner's voting account: verifyManagerChain checked it
  const triples = accountLinkTriples({
    predicates,
    wallet: link.from,
    votingAccount: getAddress(link.delegation.delegator),
  });
  const calls = await prepareAccountLinks({
    client: publicClient,
    multivault,
    triples,
    stake,
  });
  const out: PublishedTx[] = [];
  for (const call of calls)
    out.push({ part: "account-links", hash: await send(s, call) });
  return out;
}

/**
 * Publishes a link of a chain through the delegation manager (payload version
 * 2, ADRs 0041, 0050, 0053). `requester` is the connected wallet (the cookie,
 * as for version 1): it must sign for the publication's delegator
 * (`signsForDelegator`: a signer of the delegator DM, the wallet itself for
 * its manager link). The publication is checked and its chain rebuilt and
 * verified on chain (`checkPublicationThroughManager`), then pinned and
 * written with the publisher's wallet: a delegation or relay as
 * `(L, delegates to, to)`, a manager link as `(wallet, has delegation
 * manager, L)` with the wallet's account links. A refusal is a typed value;
 * the publisher being unavailable throws `PublisherError`.
 */
export async function publishThroughManager(
  payload: string,
  requester: Address,
): Promise<ManagerPublishOutcome> {
  const { publisher, predicates } = deployment();
  const s = signer(publisher);
  const publication = decodeManagerPublication(payload);
  if (!publication) return refuse({ kind: "unreadable" });
  const isLink = publication.kind === "manager-link";
  if (isLink && !predicates.hasDelegationManagerId)
    return refuse({
      kind: "predicate-missing",
      label: HAS_DELEGATION_MANAGER_LABEL,
    });
  if (
    !(await signsForDelegator(publicClient, publication, getAddress(requester)))
  ) {
    return refuse({ kind: "not-a-signer", account: getAddress(requester) });
  }
  const ctx = await readContext(s.address);
  const verdict = await checkPublicationThroughManager(ctx, publication);
  if (!verdict.ok) {
    const { fault } = verdict;
    if (fault.kind === "publication")
      return refuse({ kind: "publication", fault: fault.fault });
    if (fault.kind === "chain")
      return refuse({ kind: "chain", fault: fault.fault });
    if (fault.kind === "parent-missing")
      return refuse({ kind: "parent-missing" });
    // the row faults (unreadable, withdrawn…) belong to rows read from the graph, never to this check
    throw new Error(`Unexpected publication fault ${fault.kind}`);
  }
  if (!withinRate(publication.from)) return refuse({ kind: "rate-limited" });

  const balance = await publicClient.getBalance({ address: s.address });
  if (balance < MIN_BALANCE) {
    console.error("[publisher] low balance", formatEther(balance));
    throw new PublisherError("The Quest publisher is out of funds.", 503);
  }

  const multivault = ctx.config.multivault;
  const vault = { address: multivault, abi: multivaultV2Abi } as const;
  const [{ minDeposit }, { defaultCurveId }] = await Promise.all([
    publicClient.readContract({ ...vault, functionName: "getGeneralConfig" }),
    publicClient.readContract({
      ...vault,
      functionName: "getBondingCurveConfig",
    }),
  ]);
  const args = {
    client: publicClient,
    pin: pinThing,
    multivault,
    publication,
    stake: minDeposit,
  };
  const plan =
    isLink && predicates.hasDelegationManagerId
      ? await prepareManagerLinkPublication({
          ...args,
          predicateId: predicates.hasDelegationManagerId,
        })
      : await prepareManagerPublication({
          ...args,
          predicateId: ctx.predicateId,
        });
  if (plan.kind === "pin-failed")
    throw new PublisherError(
      `Could not pin the delegation: ${plan.reason}`,
      502,
    );

  const transactions = await sendPlan(
    s,
    multivault,
    plan,
    minDeposit,
    defaultCurveId,
  );
  const accountLinks = isLink
    ? await sendAccountLinks(s, multivault, predicates, publication, minDeposit)
    : [];
  const atoms = plan.parts.find((p) => p.kind === "atoms");
  return {
    ok: true,
    result: {
      publisher: s.address,
      tripleId: plan.tripleId,
      atoms: atoms?.kind === "atoms" ? atoms.atoms : null,
      triple: plan.parts.some((p) => p.kind === "triple"),
      transactions,
      accountLinks,
    },
  };
}

const TRIPLE_PAYLOAD = /* GraphQL */ `
  query QuestDelegationTriple($id: String!) {
    triple(term_id: $id) {
      predicate_id
      subject {
        value {
          thing {
            description
          }
        }
      }
      object {
        value {
          thing {
            description
          }
        }
      }
    }
  }
`;

const payloadSide = z
  .object({
    value: z
      .object({
        thing: z.object({ description: z.string().nullable() }).nullable(),
      })
      .nullable(),
  })
  .nullable()
  .optional();
const triplePayloadSchema = z.object({
  triple: z
    .object({
      predicate_id: z.string(),
      subject: payloadSide,
      object: payloadSide,
    })
    .nullable(),
});

const disabledAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/**
 * The hashes whose disabling revokes a claim: its delegation's own hash, and
 * for a version-2 delegation or relay the delegate link its terms name (ADR
 * 0039). Null when the triple carries no Quest payload where its predicate
 * puts it: v1 or a v2 delegation or relay as the subject of `delegates to`, a
 * v2 manager link as the object of `has delegation manager` (ADR 0053).
 */
function revocationHashes(
  ctx: PublishedContext,
  triple: z.infer<typeof triplePayloadSchema>["triple"],
): Hex[] | null {
  if (!triple) return null;
  const predicate = triple.predicate_id.toLowerCase();
  if (predicate === ctx.predicateId.toLowerCase()) {
    const description = triple.subject?.value?.thing?.description;
    const v1 = decodePublication(description);
    if (v1) return [v1.delegation.hash];
    const v2 = decodeManagerPublication(description);
    if (!v2 || v2.kind === "manager-link") return null;
    const [caveat] = v2.delegation.caveats;
    const terms =
      caveat && isAddressEqual(caveat.enforcer, ctx.config.enforcer)
        ? decodeEnforcerTerms(caveat.terms)
        : null;
    const delegateLink =
      terms?.kind === "linked" && terms.delegateLink !== zeroHash
        ? [terms.delegateLink]
        : [];
    return [v2.delegation.hash, ...delegateLink];
  }
  if (
    ctx.managerPredicateId &&
    predicate === ctx.managerPredicateId.toLowerCase()
  ) {
    const link = decodeManagerPublication(
      triple.object?.value?.thing?.description,
    );
    return link?.kind === "manager-link" ? [link.delegation.hash] : null;
  }
  return null;
}

export type Withdrawal = {
  tripleId: Hex;
  hash: Hex | null;
  reason: "withdrawn" | "still-active" | "no-position" | "not-a-delegation";
};

/**
 * Withdraws the publisher's position from each listed triple whose claim the
 * DelegationManager has revoked (ADR 0027): its delegation disabled, or, for
 * a version-2 delegation or relay, the delegate link it names (ADR 0039). A
 * claim whose signature no longer verifies but whose hash is live is not
 * revoked: a re-signed delegation keeps its hash (ADR 0054). Anyone may ask;
 * only a revocation on chain makes it act.
 */
export async function withdrawRevoked(tripleIds: Hex[]): Promise<Withdrawal[]> {
  const { publisher } = deployment();
  const s = signer(publisher);
  const ctx = await readContext(s.address);
  const vault = {
    address: ctx.config.multivault,
    abi: multivaultV2Abi,
  } as const;
  const { defaultCurveId } = await publicClient.readContract({
    ...vault,
    functionName: "getBondingCurveConfig",
  });

  const out: Withdrawal[] = [];
  for (const tripleId of tripleIds) {
    if (!isHex(tripleId) || size(tripleId) !== 32) continue;
    const read = triplePayloadSchema.parse(
      await gqlRequest(TRIPLE_PAYLOAD, { id: tripleId.toLowerCase() }),
    );
    const hashes = revocationHashes(ctx, read.triple);
    if (!hashes) {
      out.push({ tripleId, hash: null, reason: "not-a-delegation" });
      continue;
    }
    const disabled = await Promise.all(
      hashes.map((hash) =>
        publicClient.readContract({
          address: FRAMEWORK.delegationManager,
          abi: disabledAbi,
          functionName: "disabledDelegations",
          args: [hash],
        }),
      ),
    );
    if (!disabled.some(Boolean)) {
      out.push({ tripleId, hash: null, reason: "still-active" });
      continue;
    }
    const shares = await publicClient.readContract({
      ...vault,
      functionName: "getShares",
      args: [s.address, tripleId, defaultCurveId],
    });
    if (shares === 0n) {
      out.push({ tripleId, hash: null, reason: "no-position" });
      continue;
    }
    const data = encodeFunctionData({
      abi: multivaultV2Abi,
      functionName: "redeem",
      args: [s.address, tripleId, defaultCurveId, shares, 0n],
    });
    out.push({
      tripleId,
      hash: await send(s, { to: ctx.config.multivault, data, value: 0n }),
      reason: "withdrawn",
    });
  }
  return out;
}
