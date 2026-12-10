/**
 * Shared state and the cost model of the playground (spec/brainstorm/popup-free-delegation.md).
 *
 * Measured: 661k gas for a carried vote with a key-signed delegation on a plain anvil fork, which
 * lacks the P-256 precompile. Both chains have it (RIP-7212 at 0x100): a whole isValidSignature
 * with the browser key is 40,181 gas with it, 253,340 without, so it saves 213k per check.
 * 32M gas per transaction and 7M gas/s (ArbGasInfo, 13579 and 1155); minimum base fee 0.1 gwei
 * (testnet), 0.01 gwei (mainnet). Estimated: the cost of an extra link; a key-signed link's
 * extra gas with the precompile (661k - 213k - 411k = 37k, not measured end to end).
 */

export type OptionId = "opt1" | "opt1p" | "opt2" | "opt3" | "opt4";
export type Who = "Max" | "Saulo" | "Zet";
export type Persona = Who | "all";

export const OPTIONS: Record<
  OptionId,
  { title: string; short: string; blurb: string }
> = {
  opt1: {
    title: "Option 1 · browser key, full signer (PR #27 today)",
    short: "1 · today",
    blurb:
      "The browser’s P-256 key is registered on Max’s voting account (addKey). Delegations name the delegate’s wallet.",
  },
  opt1p: {
    title: "Option 1 + the publisher sends revocations (not built)",
    short: "1 + relayed revocations",
    blurb:
      "As option 1 (the publisher already shares delegations), and the Quest publisher also submits the key-signed revocations (handleOps) and pays their gas: no transaction popup for Max.",
  },
  opt2: {
    title: "Option 2 · delegator-side browser account",
    short: "2 · scoped account",
    blurb:
      "Max’s voting account delegates once to a browser account (no funds, no approvals); the browser signs each delegation from it.",
  },
  opt3: {
    title: "Option 3 · delegations name browser accounts",
    short: "3 · delegate accounts",
    blurb:
      "Every wallet has a derived browser account; delegations name it, so delegates relay and revoke from their browser.",
  },
  opt4: {
    title: "Option 4 · option 2 + a hand-off per voice",
    short: "4 · hand-off",
    blurb:
      "Delegations name wallets; each delegate’s wallet hands every voice it receives to its browser account (link 2b).",
  },
};

export const NET = {
  testnet: { label: "testnet 13579", gwei: 0.1 },
  mainnet: { label: "mainnet 1155", gwei: 0.01 },
};
export const TX_GAS_CAP = 32_000_000;
export const TX_OVERHEAD = 60_000; // handleOps / redeemDelegations envelope, estimated
/** What the P-256 precompile saves per check: 253,340 - 40,181 gas (fork tests, 2026-12-08). */
export const NO_PRECOMPILE_EXTRA = 213_000;

export const state = {
  tab: "play" as "play" | "compare",
  option: "opt1" as OptionId,
  persona: "all" as Persona,
  relay: true,
  maxBrowser: true,
  sauloAgent: false,
  zetAgent: false,
  speed: 650,
  network: "mainnet" as keyof typeof NET,
  congestion: 1,
  rip7212: true, // the chain has the precompile; off = a plain anvil fork
  voices: 50,
  keyShare: 80,
  base: 411_000,
  extraLink: 80_000,
  p256: 37_000, // extra gas of a key-signed link, with the precompile
};
export type State = typeof state;

export const isAgent = (s: State, who: Who) =>
  (who === "Saulo" && s.sauloAgent) || (who === "Zet" && s.zetAgent);
export const usesMaxBrowserAccount = (s: State) =>
  s.maxBrowser &&
  (s.option === "opt2" || s.option === "opt3" || s.option === "opt4");
export const browserRelays = (s: State) =>
  s.option === "opt3" || s.option === "opt4";

// ─── the delegation chain a vote redeems ──────────────────────────────────────

export type ChainLink = {
  n: string;
  from: string;
  to: string;
  sig: "ECDSA" | "P-256";
};

/** The links of Max's voice, root first, with the node ids of the map. */
export function chainLinks(s: State, maxBrowser = s.maxBrowser): ChainLink[] {
  const links: ChainLink[] = [];
  const ba =
    maxBrowser &&
    (s.option === "opt2" || s.option === "opt3" || s.option === "opt4");
  let at = "maxVA";
  if (ba) {
    links.push({ n: "1", from: "maxVA", to: "maxBA", sig: "ECDSA" });
    at = "maxBA";
  }
  const saulo = s.option === "opt3" ? "sauloBA" : "sauloEOA";
  links.push({
    n: "2",
    from: at,
    to: saulo,
    sig: maxBrowser ? "P-256" : "ECDSA",
  });
  at = saulo;
  if (s.option === "opt4") {
    links.push({ n: "2b", from: "sauloEOA", to: "sauloBA", sig: "ECDSA" });
    at = "sauloBA";
  }
  if (s.relay) {
    const zet = s.option === "opt3" ? "zetBA" : "zetEOA";
    links.push({
      n: "3",
      from: at,
      to: zet,
      sig: at.endsWith("BA") ? "P-256" : "ECDSA",
    });
  }
  return links;
}

// ─── gas ──────────────────────────────────────────────────────────────────────

export function voiceGas(s: State, maxBrowser: boolean) {
  const links = chainLinks(s, maxBrowser);
  const p256 = s.rip7212 ? s.p256 : s.p256 + NO_PRECOMPILE_EXTRA;
  const p256Links = links.filter((l) => l.sig === "P-256").length;
  return {
    gas: s.base + (links.length - 1) * s.extraLink + p256Links * p256,
    links: links.length,
    p256Links,
  };
}

export function gasModel(s: State) {
  const browser = voiceGas(s, true);
  const wallet = voiceGas(s, false);
  const share = s.keyShare / 100;
  const perVoice = share * browser.gas + (1 - share) * wallet.gas;
  const total = s.voices * perVoice;
  const perTx = Math.max(1, Math.floor((TX_GAS_CAP - TX_OVERHEAD) / perVoice));
  const txs = Math.ceil(s.voices / perTx);
  const gwei = NET[s.network].gwei * s.congestion;
  const trust = ((total + txs * TX_OVERHEAD) * gwei) / 1e9;
  return {
    browser,
    wallet,
    perVoice,
    total,
    perTx,
    txs,
    trust,
    perVoiceTrust: (perVoice * gwei) / 1e9,
    minDeposit: 0.001,
    seconds: total / 7_000_000,
  };
}

// ─── a stolen key ─────────────────────────────────────────────────────────────

export const POWERS = [
  "Change the owner, add keys, upgrade the account",
  "Move the voting account’s balance",
  "Deposit through the MultiVault approval (votes outside the enforcer)",
  "Hand out votes, within the enforcer and the caps",
  "Revoke Max’s delegations",
];

export function stolen(s: State): { can: boolean[]; kill: string } {
  if (!s.maxBrowser)
    return {
      can: [false, false, false, false, false],
      kill: "No browser key: nothing to steal.",
    };
  if (s.option === "opt1" || s.option === "opt1p")
    return {
      can: [true, true, true, true, true],
      kill: 'Race the thief: the wallet removes the key (a wallet-signed "remove every key" is still to build) and revokes the MultiVault approval. A changed owner is final.',
    };
  return {
    can: [false, false, false, true, true],
    kill: "MetaMask revokes link 1: one operation disables everything the browser signed.",
  };
}

// ─── formatting ───────────────────────────────────────────────────────────────

export const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 0 });
export const fmtK = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`;
export const fmtTrust = (n: number) =>
  n === 0 ? "0" : n < 0.0001 ? n.toExponential(2) : n.toFixed(6);
