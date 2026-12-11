import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  concatHex,
  encodePacked,
  getAddress,
  hexToBigInt,
  isAddressEqual,
  pad,
  parseAbi,
  recoverTypedDataAddress,
  size,
  slice,
  toFunctionSelector,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { z } from "zod";

import { FRAMEWORK } from "./framework";
import {
  delegationTypedData,
  freshSalt,
  signDelegation,
  type SignedDelegation,
} from "./signing";

/**
 * What the member's agent may do as their wallet (ADR 0102).
 *
 * A ceiling is the delegation the wallet signs once, in a terminal, to its
 * agent account: one per scope, with the agent key as its only redeemer. An
 * agent link is the delegation the agent account gives the agent key under a
 * ceiling; the wallet signs it in the app, and it can only tighten the
 * ceiling. The caveats are the Intuition agent skill's, read here strictly:
 * a ceiling with a caveat this module does not know is refused.
 */

export const AGENT_SCOPES = ["positions", "create"] as const;
/** `positions`: deposit and withdraw, credited to the wallet. `create`: atoms and triples. */
export type AgentScope = (typeof AGENT_SCOPES)[number];

const selector = (signature: string): Hex =>
  toFunctionSelector(`function ${signature}`);

const DEPOSIT_METHODS: readonly Hex[] = [
  selector("deposit(address,bytes32,uint256,uint256)"),
  selector("depositBatch(address,bytes32[],uint256[],uint256[],uint256[])"),
];
const WITHDRAW_METHODS: readonly Hex[] = [
  selector("redeem(address,bytes32,uint256,uint256,uint256)"),
  selector("redeemBatch(address,bytes32[],uint256[],uint256[],uint256[])"),
];
/** The MultiVault methods a ceiling of each scope allows, as the skill signs them. */
export const SCOPE_METHODS: Record<AgentScope, readonly Hex[]> = {
  positions: [...DEPOSIT_METHODS, ...WITHDRAW_METHODS],
  create: [
    selector("createAtoms(bytes[],uint256[])"),
    selector("createTriples(bytes32[],bytes32[],bytes32[],uint256[])"),
  ],
};

const E = FRAMEWORK.enforcers;

const sameSet = (a: readonly Hex[], b: readonly Hex[]): boolean =>
  a.length === b.length &&
  a.every((x) => b.some((y) => x.toLowerCase() === y.toLowerCase()));

/** Fixed-width `terms` cut into their `width`-byte items, or null when they do not divide. */
function chunks(terms: Hex, width: number): Hex[] | null {
  const length = size(terms);
  if (length === 0 || length % width !== 0) return null;
  return Array.from({ length: length / width }, (_, i) =>
    slice(terms, i * width, (i + 1) * width),
  );
}

/** The caveats this module reads, by what each one limits. */
type CaveatKind =
  | "targets"
  | "methods"
  | "receiver"
  | "cap"
  | "expiry"
  | "redeemer";

const KIND_BY_ENFORCER: readonly (readonly [Address, CaveatKind])[] = [
  [E.allowedTargets, "targets"],
  [E.allowedMethods, "methods"],
  [E.allowedCalldata, "receiver"],
  [E.nativeTokenTransferAmount, "cap"],
  [E.timestamp, "expiry"],
  [E.redeemer, "redeemer"],
];

/** Each caveat's terms by kind; null when one is unknown or comes twice. */
function caveatsByKind(
  delegation: Delegation,
): Partial<Record<CaveatKind, Hex>> | null {
  const found: Partial<Record<CaveatKind, Hex>> = {};
  for (const caveat of delegation.caveats) {
    const kind = KIND_BY_ENFORCER.find(([enforcer]) =>
      isAddressEqual(enforcer, caveat.enforcer),
    )?.[1];
    if (!kind || kind in found) return null;
    found[kind] = caveat.terms;
  }
  return found;
}

/** A cumulative cap's wei: `NativeTokenTransferAmountEnforcer` takes one uint256. */
const capOf = (terms: Hex | undefined): bigint | null | "malformed" => {
  if (terms === undefined) return null;
  return size(terms) === 32 ? hexToBigInt(terms) : "malformed";
};

/** An expiry's second: `TimestampEnforcer` takes (after, before), and the skill leaves `after` at zero. */
const expiryOfTerms = (terms: Hex | undefined): bigint | null | "malformed" => {
  if (terms === undefined) return null;
  if (size(terms) !== 32 || hexToBigInt(slice(terms, 0, 16)) !== 0n)
    return "malformed";
  const before = hexToBigInt(slice(terms, 16, 32));
  return before === 0n ? "malformed" : before;
};

export interface Ceiling {
  scope: AgentScope;
  delegation: SignedDelegation;
  /** Total TRUST, in wei, ever spent under this ceiling; null when the member chose none. */
  cap: bigint | null;
  /** The second it stops at; null when the member chose none. */
  expiresAt: bigint | null;
}

/** What the terminal setup produced: who the agent is, and the ceilings the wallet signed. */
export interface AgentSetup {
  chainId: number;
  wallet: Address;
  /** The agent key's address. */
  agent: Address;
  /** The wallet's agent account. */
  account: Address;
  ceilings: Ceiling[];
}

export const SETUP_CODE_PREFIX = "quest-agent-setup.v1";
export const LINK_CODE_PREFIX = "quest-agent-link.v1";

const hex = z.custom<Hex>(
  (value) => typeof value === "string" && /^0x([0-9a-fA-F]{2})*$/.test(value),
);
const address = z.custom<Address>(
  (value) => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value),
);
const delegationJson = z.object({
  delegate: address,
  delegator: address,
  authority: hex,
  caveats: z.array(z.object({ enforcer: address, terms: hex, args: hex })),
  salt: hex,
  signature: hex,
});
const setupJson = z.object({
  v: z.literal(1),
  chainId: z.number().int(),
  wallet: address,
  agent: address,
  account: address,
  ceilings: z.array(delegationJson).min(1),
});
const linkJson = z.object({
  v: z.literal(1),
  chainId: z.number().int(),
  wallet: address,
  agent: address,
  account: address,
  links: z.array(delegationJson).min(1),
});

const toBase64Url = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
};

const fromBase64Url = (text: string): string | null => {
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    );
  } catch {
    return null;
  }
};

/** The JSON under `prefix` in a pasted code; undefined when it is not such a code. */
function readCode(code: string, prefix: string): unknown {
  const trimmed = code.trim();
  if (!trimmed.startsWith(`${prefix}.`)) return undefined;
  const text = fromBase64Url(trimmed.slice(prefix.length + 1));
  if (text === null) return undefined;
  try {
    // checked by zod at each caller
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const toJson = ({ hash: _hash, ...delegation }: SignedDelegation) => ({
  delegate: delegation.delegate,
  delegator: delegation.delegator,
  authority: delegation.authority,
  caveats: delegation.caveats.map(({ enforcer, terms, args }) => ({
    enforcer,
    terms,
    args,
  })),
  salt: delegation.salt,
  signature: delegation.signature,
});

const fromJson = (json: z.infer<typeof delegationJson>): SignedDelegation => {
  const delegation: Delegation = {
    delegate: getAddress(json.delegate),
    delegator: getAddress(json.delegator),
    authority: json.authority,
    caveats: json.caveats.map((caveat) => ({
      enforcer: getAddress(caveat.enforcer),
      terms: caveat.terms,
      args: caveat.args,
    })),
    salt: json.salt,
    signature: json.signature,
  };
  return { ...delegation, hash: getDelegationHashOffchain(delegation) };
};

/** Why a pasted setup code is refused. */
export type SetupCodeFault =
  | "not-a-code"
  | "wrong-chain"
  | "wrong-wallet"
  | "wrong-account"
  | "agent-is-wallet"
  | "unknown-ceiling"
  | "wrong-contract"
  | "wrong-receiver"
  | "wrong-redeemer"
  | "bad-signature"
  | "scope-twice";

export type SetupCodeResult =
  | { ok: true; setup: AgentSetup }
  | { ok: false; fault: SetupCodeFault };

/**
 * Reads one ceiling strictly: root authority, wallet to agent account, the
 * caveats of exactly one scope, the agent as its only redeemer, signed by the
 * wallet. Anything else is a fault, never a partial reading.
 */
async function readCeiling(
  delegation: SignedDelegation,
  {
    chainId,
    wallet,
    account,
    agent,
    multivault,
  }: {
    chainId: number;
    wallet: Address;
    account: Address;
    agent: Address;
    multivault: Address;
  },
): Promise<Ceiling | SetupCodeFault> {
  if (
    delegation.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase() ||
    !isAddressEqual(delegation.delegator, wallet) ||
    !isAddressEqual(delegation.delegate, account)
  )
    return "unknown-ceiling";
  const caveats = caveatsByKind(delegation);
  if (!caveats?.targets || !caveats.methods || !caveats.redeemer)
    return "unknown-ceiling";

  const targets = chunks(caveats.targets, 20);
  if (targets?.length !== 1 || !isAddressEqual(targets[0], multivault))
    return "wrong-contract";

  const methods = chunks(caveats.methods, 4);
  const scope = AGENT_SCOPES.find(
    (name) => methods && sameSet(methods, SCOPE_METHODS[name]),
  );
  if (!scope) return "unknown-ceiling";

  // deposits and withdrawals name their receiver first: it must be the wallet.
  // A creation has no such argument; the wallet itself is the creator.
  if (scope === "positions") {
    const expected = encodePacked(
      ["uint256", "bytes32"],
      [4n, pad(wallet, { size: 32 })],
    );
    if (caveats.receiver?.toLowerCase() !== expected.toLowerCase())
      return "wrong-receiver";
  } else if (caveats.receiver !== undefined) return "unknown-ceiling";

  const redeemers = chunks(caveats.redeemer, 20);
  if (redeemers?.length !== 1 || !isAddressEqual(redeemers[0], agent))
    return "wrong-redeemer";

  const cap = capOf(caveats.cap);
  const expiresAt = expiryOfTerms(caveats.expiry);
  if (cap === "malformed" || expiresAt === "malformed")
    return "unknown-ceiling";

  let signer: Address;
  try {
    signer = await recoverTypedDataAddress({
      ...delegationTypedData(delegation, chainId),
      signature: delegation.signature,
    });
  } catch {
    return "bad-signature";
  }
  if (!isAddressEqual(signer, wallet)) return "bad-signature";

  return { scope, delegation, cap, expiresAt };
}

/**
 * Reads the setup code the agent skill printed, for the connected `wallet`
 * and its derived agent `account`. Every ceiling must pass, or the whole code
 * is refused: nothing in it is shown or kept otherwise.
 */
export async function decodeSetupCode(
  code: string,
  expected: {
    chainId: number;
    wallet: Address;
    account: Address;
    multivault: Address;
  },
): Promise<SetupCodeResult> {
  const parsed = setupJson.safeParse(readCode(code, SETUP_CODE_PREFIX));
  if (!parsed.success) return { ok: false, fault: "not-a-code" };
  const json = parsed.data;
  if (json.chainId !== expected.chainId)
    return { ok: false, fault: "wrong-chain" };
  if (!isAddressEqual(json.wallet, expected.wallet))
    return { ok: false, fault: "wrong-wallet" };
  if (!isAddressEqual(json.account, expected.account))
    return { ok: false, fault: "wrong-account" };
  if (
    isAddressEqual(json.agent, expected.wallet) ||
    isAddressEqual(json.agent, expected.account)
  )
    return { ok: false, fault: "agent-is-wallet" };

  const agent = getAddress(json.agent);
  const ceilings: Ceiling[] = [];
  for (const item of json.ceilings) {
    const ceiling = await readCeiling(fromJson(item), { ...expected, agent });
    if (typeof ceiling === "string") return { ok: false, fault: ceiling };
    if (ceilings.some((c) => c.scope === ceiling.scope))
      return { ok: false, fault: "scope-twice" };
    ceilings.push(ceiling);
  }
  return {
    ok: true,
    setup: {
      chainId: expected.chainId,
      wallet: getAddress(expected.wallet),
      agent,
      account: getAddress(expected.account),
      ceilings,
    },
  };
}

/** The setup code of `setup`, as the agent skill prints it. */
export function encodeSetupCode(setup: AgentSetup): string {
  const json: z.infer<typeof setupJson> = {
    v: 1,
    chainId: setup.chainId,
    wallet: setup.wallet,
    agent: setup.agent,
    account: setup.account,
    ceilings: setup.ceilings.map((ceiling) => toJson(ceiling.delegation)),
  };
  return `${SETUP_CODE_PREFIX}.${toBase64Url(JSON.stringify(json))}`;
}

/** The limits the member sets from the profile, under one ceiling. */
export interface AgentLimits {
  /** Total TRUST, in wei, the agent may spend under this link; null leaves the ceiling's cap alone. */
  cap: bigint | null;
  /** The second the link stops at. */
  expiresAt: bigint;
  /** `positions` only: false keeps the agent to deposits. */
  canWithdraw: boolean;
}

export interface AgentLink extends AgentLimits {
  scope: AgentScope;
  delegation: SignedDelegation;
}

/**
 * The unsigned agent link under `ceiling`, from the agent account to the
 * agent key. It carries only what tightens: the ceiling's own caveats still
 * run on every action, so the contract, the receiver and the redeemer are
 * not repeated.
 */
export function buildAgentLink({
  setup,
  ceiling,
  limits,
  now,
  salt = freshSalt(),
}: {
  setup: AgentSetup;
  ceiling: Ceiling;
  limits: AgentLimits;
  /** The chain's time, in seconds. */
  now: bigint;
  salt?: Hex;
}): Delegation {
  if (limits.expiresAt <= now)
    throw new Error("An agent link expires in the future");
  if (ceiling.expiresAt !== null && limits.expiresAt > ceiling.expiresAt)
    throw new Error("An agent link cannot outlast its ceiling");
  if (limits.cap !== null) {
    if (limits.cap <= 0n) throw new Error("An agent link’s cap is above zero");
    if (ceiling.cap !== null && limits.cap > ceiling.cap)
      throw new Error("An agent link’s cap cannot exceed its ceiling’s");
  }
  // withdrawals exist for positions only: the choice says nothing of another scope
  const depositsOnly = ceiling.scope === "positions" && !limits.canWithdraw;
  return {
    delegate: setup.agent,
    delegator: setup.account,
    authority: ceiling.delegation.hash,
    caveats: [
      ...(!depositsOnly
        ? []
        : [
            {
              enforcer: E.allowedMethods,
              terms: concatHex([...DEPOSIT_METHODS]),
              args: "0x" as const,
            },
          ]),
      ...(limits.cap === null
        ? []
        : [
            {
              enforcer: E.nativeTokenTransferAmount,
              terms: encodePacked(["uint256"], [limits.cap]),
              args: "0x" as const,
            },
          ]),
      {
        enforcer: E.timestamp,
        terms: encodePacked(["uint128", "uint128"], [0n, limits.expiresAt]),
        args: "0x" as const,
      },
    ],
    salt,
    signature: "0x",
  };
}

/**
 * The wallet signs an agent link: the agent account, a HybridDeleGator,
 * accepts its owner's ECDSA signature of the payload (ERC-1271).
 */
export function signAgentLink(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  link: Delegation,
  setup: AgentSetup,
): Promise<SignedDelegation> {
  if (!isAddressEqual(wallet.account.address, setup.wallet))
    throw new Error(
      `The agent links of ${setup.wallet} are signed by that wallet, not ${wallet.account.address}`,
    );
  if (
    !isAddressEqual(link.delegator, setup.account) ||
    !isAddressEqual(link.delegate, setup.agent) ||
    !setup.ceilings.some(
      (c) => c.delegation.hash.toLowerCase() === link.authority.toLowerCase(),
    )
  )
    throw new Error(
      "Only an agent link under one of its ceilings is signed here",
    );
  return signDelegation(wallet, link, setup.chainId);
}

/** Reads a signed delegation back as an agent link of `setup`; null when it is not one. */
export function readAgentLink(
  setup: AgentSetup,
  delegation: SignedDelegation,
): AgentLink | null {
  const ceiling = setup.ceilings.find(
    (c) =>
      c.delegation.hash.toLowerCase() === delegation.authority.toLowerCase(),
  );
  if (
    !ceiling ||
    !isAddressEqual(delegation.delegator, setup.account) ||
    !isAddressEqual(delegation.delegate, setup.agent)
  )
    return null;
  const caveats = caveatsByKind(delegation);
  if (!caveats || caveats.targets || caveats.receiver || caveats.redeemer)
    return null;
  const cap = capOf(caveats.cap);
  const expiresAt = expiryOfTerms(caveats.expiry);
  if (cap === "malformed" || expiresAt === "malformed" || expiresAt === null)
    return null;
  let canWithdraw = true;
  if (caveats.methods !== undefined) {
    const methods = chunks(caveats.methods, 4);
    if (
      ceiling.scope !== "positions" ||
      !methods ||
      !sameSet(methods, DEPOSIT_METHODS)
    )
      return null;
    canWithdraw = false;
  }
  return { scope: ceiling.scope, delegation, cap, expiresAt, canWithdraw };
}

/** The link code the member pastes to their agent: the agent links in force, one per scope. */
export function encodeLinkCode(
  setup: AgentSetup,
  links: readonly SignedDelegation[],
): string {
  const json: z.infer<typeof linkJson> = {
    v: 1,
    chainId: setup.chainId,
    wallet: setup.wallet,
    agent: setup.agent,
    account: setup.account,
    links: links.map(toJson),
  };
  return `${LINK_CODE_PREFIX}.${toBase64Url(JSON.stringify(json))}`;
}

/** The agent links in a link code of `setup`; null when it is not one, or holds anything else. */
export function decodeLinkCode(
  code: string,
  setup: AgentSetup,
): AgentLink[] | null {
  const parsed = linkJson.safeParse(readCode(code, LINK_CODE_PREFIX));
  if (
    !parsed.success ||
    parsed.data.chainId !== setup.chainId ||
    !isAddressEqual(parsed.data.wallet, setup.wallet) ||
    !isAddressEqual(parsed.data.agent, setup.agent) ||
    !isAddressEqual(parsed.data.account, setup.account)
  )
    return null;
  const links: AgentLink[] = [];
  for (const item of parsed.data.links) {
    const link = readAgentLink(setup, fromJson(item));
    if (!link) return null;
    links.push(link);
  }
  return links;
}

const delegationManagerAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);
const spentAbi = parseAbi([
  "function spentMap(address delegationManager, bytes32 delegationHash) view returns (uint256)",
]);

/** What the chain says of one ceiling or agent link. */
export interface PermissionState {
  isDisabled: boolean;
  /** Wei spent so far against its cap; counted even when it carries none. */
  spent: bigint;
}

/** Whether `delegation` was disabled, and what was spent under it. */
export async function readPermissionState(
  client: Pick<PublicClient, "readContract">,
  delegation: SignedDelegation,
): Promise<PermissionState> {
  const [isDisabled, spent] = await Promise.all([
    client.readContract({
      address: FRAMEWORK.delegationManager,
      abi: delegationManagerAbi,
      functionName: "disabledDelegations",
      args: [delegation.hash],
    }),
    client.readContract({
      address: E.nativeTokenTransferAmount,
      abi: spentAbi,
      functionName: "spentMap",
      args: [FRAMEWORK.delegationManager, delegation.hash],
    }),
  ]);
  return { isDisabled, spent };
}

/** The code of a wallet upgraded with EIP-7702 to the framework's delegator. */
const UPGRADED_CODE = concatHex([
  "0xef0100",
  FRAMEWORK.eip7702DeleGatorImpl,
]).toLowerCase();

/** Whether `wallet` is upgraded to the framework's EIP-7702 delegator: its ceilings only count then. */
export async function isWalletUpgraded(
  client: Pick<PublicClient, "getCode">,
  wallet: Address,
): Promise<boolean> {
  const code = await client.getCode({ address: wallet });
  return code?.toLowerCase() === UPGRADED_CODE;
}
