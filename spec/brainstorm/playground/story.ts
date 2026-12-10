/**
 * The full scenario, step by step: who acts, what their screen says, the wallet popups they get,
 * the messages between the parts of the system, and what changes on chain.
 */
import {
  browserRelays,
  chainLinks,
  isAgent,
  usesMaxBrowserAccount,
  type State,
  type Who,
} from "./model";

// ─── the map ──────────────────────────────────────────────────────────────────

export type Lane = "off" | "acct" | "chain";
export type MapNode = {
  id: string;
  label: string;
  sub: string;
  lane: Lane;
  x: number;
  y: number;
  w: number;
  h: number;
  who?: Who | "Quest";
};

const OFF_Y = 46;
const ACCT_Y = 236;
const CHAIN_Y = 446;

export const MAP: MapNode[] = [
  {
    id: "maxB",
    label: "Max’s browser",
    sub: "Quest app",
    lane: "off",
    x: 14,
    y: OFF_Y,
    w: 170,
    h: 84,
    who: "Max",
  },
  {
    id: "sauloB",
    label: "Saulo’s browser",
    sub: "Quest app",
    lane: "off",
    x: 214,
    y: OFF_Y,
    w: 170,
    h: 84,
    who: "Saulo",
  },
  {
    id: "zetB",
    label: "Zet’s browser",
    sub: "Quest app",
    lane: "off",
    x: 414,
    y: OFF_Y,
    w: 170,
    h: 84,
    who: "Zet",
  },
  {
    id: "server",
    label: "Quest server",
    sub: "publisher service",
    lane: "off",
    x: 640,
    y: OFF_Y,
    w: 170,
    h: 84,
    who: "Quest",
  },
  {
    id: "ipfs",
    label: "IPFS",
    sub: "signed payloads",
    lane: "off",
    x: 840,
    y: OFF_Y,
    w: 150,
    h: 84,
  },
  {
    id: "indexer",
    label: "Indexer",
    sub: "GraphQL",
    lane: "off",
    x: 1020,
    y: OFF_Y,
    w: 166,
    h: 84,
  },

  {
    id: "maxEOA",
    label: "Max’s wallet",
    sub: "EOA",
    lane: "acct",
    x: 6,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Max",
  },
  {
    id: "maxVA",
    label: "Max’s voting acct",
    sub: "HybridDeleGator",
    lane: "acct",
    x: 154,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Max",
  },
  {
    id: "maxBA",
    label: "Max’s browser acct",
    sub: "HybridDeleGator",
    lane: "acct",
    x: 302,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Max",
  },
  {
    id: "sauloEOA",
    label: "Saulo’s wallet",
    sub: "EOA",
    lane: "acct",
    x: 450,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Saulo",
  },
  {
    id: "sauloBA",
    label: "Saulo’s browser acct",
    sub: "HybridDeleGator",
    lane: "acct",
    x: 598,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Saulo",
  },
  {
    id: "zetEOA",
    label: "Zet’s wallet",
    sub: "EOA",
    lane: "acct",
    x: 746,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Zet",
  },
  {
    id: "zetBA",
    label: "Zet’s browser acct",
    sub: "HybridDeleGator",
    lane: "acct",
    x: 894,
    y: ACCT_Y,
    w: 140,
    h: 92,
    who: "Zet",
  },
  {
    id: "pub",
    label: "Publisher wallet",
    sub: "account 11 · OWS",
    lane: "acct",
    x: 1042,
    y: ACCT_Y,
    w: 144,
    h: 92,
    who: "Quest",
  },

  {
    id: "ep",
    label: "EntryPoint",
    sub: "v0.7 · handleOps",
    lane: "chain",
    x: 14,
    y: CHAIN_Y,
    w: 220,
    h: 96,
  },
  {
    id: "dm",
    label: "DelegationManager",
    sub: "redeem · disable",
    lane: "chain",
    x: 290,
    y: CHAIN_Y,
    w: 250,
    h: 96,
  },
  {
    id: "qve",
    label: "QuestVoteEnforcer",
    sub: "caveat on every link",
    lane: "chain",
    x: 596,
    y: CHAIN_Y,
    w: 230,
    h: 96,
  },
  {
    id: "mv",
    label: "MultiVault",
    sub: "votes · approvals · graph",
    lane: "chain",
    x: 882,
    y: CHAIN_Y,
    w: 304,
    h: 96,
  },
];

export const LANES: { lane: Lane; title: string; y: number; h: number }[] = [
  { lane: "off", title: "Off chain", y: OFF_Y - 30, h: 128 },
  { lane: "acct", title: "Accounts (on chain)", y: ACCT_Y - 30, h: 136 },
  { lane: "chain", title: "Contracts (on chain)", y: CHAIN_Y - 30, h: 140 },
];

export function visibleNodes(s: State): Set<string> {
  const v = new Set(MAP.map((n) => n.id));
  if (!usesMaxBrowserAccount(s)) v.delete("maxBA");
  if (!browserRelays(s)) v.delete("sauloBA");
  if (!(s.option === "opt3" && s.relay)) v.delete("zetBA");
  if (!s.relay) {
    v.delete("zetB");
    v.delete("zetEOA");
  }
  return v;
}

// ─── the world ────────────────────────────────────────────────────────────────

export type Delegation = {
  n: string;
  from: string;
  to: string;
  label: string;
  status: "active" | "revoked";
};

export type World = {
  connected: Set<Who>;
  deployed: Set<string>;
  keys: Set<string>;
  approval: boolean;
  budget: number;
  delegations: Delegation[];
  pinned: number;
  claims: number;
  publisherStakes: number;
  disabled: number;
  maxShares: number;
  voterShares: number;
  inbox: Record<Who, string[]>;
};

export function freshWorld(): World {
  return {
    connected: new Set(),
    deployed: new Set(),
    keys: new Set(),
    approval: false,
    budget: 0,
    delegations: [],
    pinned: 0,
    claims: 0,
    publisherStakes: 0,
    disabled: 0,
    maxShares: 0,
    voterShares: 0,
    inbox: { Max: [], Saulo: [], Zet: [] },
  };
}

export function badges(id: string, w: World, s: State): string[] {
  const agent = (who: Who) =>
    isAgent(s, who) ? "agent · OWS wallet" : "MetaMask";
  switch (id) {
    case "maxB":
      return [
        w.keys.has("maxVA") || w.keys.has("maxBA")
          ? "MetaMask + browser key"
          : "MetaMask",
      ];
    case "sauloB":
      return [
        isAgent(s, "Saulo")
          ? "agent (OWS)"
          : w.keys.has("sauloBA")
            ? "MetaMask + browser key"
            : "MetaMask",
      ];
    case "zetB":
      return [
        isAgent(s, "Zet")
          ? "agent (OWS)"
          : w.keys.has("zetBA")
            ? "MetaMask + browser key"
            : "MetaMask",
      ];
    case "server":
      return ["verifies, pins, publishes"];
    case "ipfs":
      return [`${w.pinned} pinned`];
    case "indexer":
      return [`${w.claims} claims indexed`];
    case "maxEOA":
      return [
        "MetaMask",
        `shares: ${w.maxShares} vote${w.maxShares === 1 ? "" : "s"}`,
      ];
    case "maxVA":
      return w.deployed.has("maxVA")
        ? [
            `budget ${w.budget.toFixed(2)} TRUST`,
            w.keys.has("maxVA")
              ? "+ browser key (full signer)"
              : "owner: Max’s wallet",
          ]
        : ["not deployed"];
    case "maxBA":
    case "sauloBA":
    case "zetBA":
      return w.deployed.has(id)
        ? ["no funds", w.keys.has(id) ? "browser key ✓" : "no key"]
        : ["derived, not deployed"];
    case "sauloEOA":
      return [agent("Saulo")];
    case "zetEOA":
      return [
        agent("Zet"),
        `shares: ${w.voterShares} own vote${w.voterShares === 1 ? "" : "s"}`,
      ];
    case "pub":
      return [
        `stakes on ${w.publisherStakes} claim${w.publisherStakes === 1 ? "" : "s"}`,
      ];
    case "ep":
      return ["runs user operations"];
    case "dm":
      return [
        `${w.delegations.filter((d) => d.status === "active").length} live links · ${w.disabled} disabled`,
      ];
    case "qve":
      return ["domain · cap per quest · deposit only"];
    case "mv":
      return [
        `approve(Max’s VA, DEPOSIT) ${w.approval ? "✓" : "—"}`,
        `${w.claims} delegation claims`,
      ];
  }
  return [];
}

// ─── steps ────────────────────────────────────────────────────────────────────

export type PopupKind = "connect" | "signature" | "transaction";
export type Popup = { kind: PopupKind; title: string; lines: string[] };
export type MsgKind = "sign" | "http" | "tx" | "call" | "read";
export type Msg = { from: string; to: string; label: string; kind: MsgKind };

export type Step = {
  who: Who;
  title: string;
  setup?: boolean;
  screen: { headline: string; body: string; button: string };
  popups: Popup[];
  silent: string[];
  msgs: Msg[];
  apply: (w: World) => void;
};

const device = (who: Who) =>
  ({ Max: "maxB", Saulo: "sauloB", Zet: "zetB" })[who];
const eoa = (who: Who) =>
  ({ Max: "maxEOA", Saulo: "sauloEOA", Zet: "zetEOA" })[who];

const m = (from: string, to: string, label: string, kind: MsgKind): Msg => ({
  from,
  to,
  label,
  kind,
});

function publish(from: string, what: string): Msg[] {
  return [
    m(from, "server", `POST /publish-delegation (${what})`, "http"),
    m("server", "dm", "verify the chain (eth_call)", "read"),
    m("server", "ipfs", "pin the signed payload", "http"),
    m("server", "pub", "OWS signs", "sign"),
    m("pub", "mv", "createAtoms + createTriples + stake", "tx"),
    m("mv", "indexer", "claim indexed", "read"),
  ];
}

function unpublish(from: string): Msg[] {
  return [
    m(from, "server", "POST /unpublish-delegations", "http"),
    m("server", "dm", "disabledDelegations(hash)? ✓", "read"),
    m("pub", "mv", "redeem the publisher’s stake", "tx"),
  ];
}

/** A person's popups; an agent signs the same things through OWS, with no popup. */
function act(s: State, who: Who, popups: Popup[], silent: string[] = []) {
  if (!isAgent(s, who)) return { popups, silent };
  return {
    popups: [],
    silent: [
      ...silent,
      ...popups
        .filter((p) => p.kind !== "connect")
        .map((p) => `agent signs via OWS: ${p.title}`),
    ],
  };
}

const connect = (): Popup => ({
  kind: "connect",
  title: "Connect to Quest",
  lines: ["quest.intuition.box wants to see your address"],
});
const sig = (title: string, ...lines: string[]): Popup => ({
  kind: "signature",
  title,
  lines,
});
const tx = (title: string, ...lines: string[]): Popup => ({
  kind: "transaction",
  title,
  lines,
});

const addDelegation = (w: World, d: Omit<Delegation, "status">) => {
  w.delegations.push({ ...d, status: "active" });
  w.pinned += 1;
  w.claims += 1;
  w.publisherStakes += 1;
};
const revoke = (w: World, n: string) => {
  const d = w.delegations.find((x) => x.n === n && x.status === "active");
  if (d) d.status = "revoked";
  w.disabled += 1;
  w.publisherStakes = Math.max(0, w.publisherStakes - 1);
};

export function story(s: State): Step[] {
  const o = s.option;
  const steps: Step[] = [];
  const maxBA = usesMaxBrowserAccount(s);
  const maxDelegator = maxBA ? "maxBA" : "maxVA";
  const sauloRecv = o === "opt3" ? "sauloBA" : "sauloEOA";
  const sauloRelayer = browserRelays(s) ? "sauloBA" : "sauloEOA";
  const zetRecv = o === "opt3" ? "zetBA" : "zetEOA";
  const voter: Who = s.relay ? "Zet" : "Saulo";
  const links = chainLinks(s);

  // ── Max ──
  steps.push({
    who: "Max",
    title: "Connect his wallet",
    setup: true,
    screen: {
      headline: "Welcome to Quest",
      body: "Connect your wallet to vote and to choose delegates.",
      button: "Connect wallet",
    },
    popups: [connect()],
    silent: [],
    msgs: [m("maxB", "server", "connect (wallet cookie)", "http")],
    apply: (w) => w.connected.add("Max"),
  });
  steps.push({
    who: "Max",
    title: "Set up his voting account",
    setup: true,
    screen: {
      headline: "Your voting account",
      body: "Delegates vote with a budget you set aside. Three transactions: create the account, let it deposit for you, fund it.",
      button: "Set up with 1 TRUST",
    },
    popups: [
      tx(
        "Create your voting account",
        "SimpleFactory.deploy(HybridDeleGator)",
        "owner: your wallet · address derived from it",
      ),
      tx(
        "Let it deposit for you",
        "MultiVault.approve(votingAccount, DEPOSIT)",
        "deposits only: it can never redeem your shares",
      ),
      tx("Fund the budget", "send 1 TRUST to your voting account"),
    ],
    silent: [],
    msgs: [
      m("maxB", "maxEOA", "MetaMask signs 3 transactions", "sign"),
      m("maxEOA", "maxVA", "deploy (factory)", "tx"),
      m("maxEOA", "mv", "approve(votingAccount, DEPOSIT)", "tx"),
      m("maxEOA", "maxVA", "send 1 TRUST", "tx"),
    ],
    apply: (w) => {
      w.deployed.add("maxVA");
      w.approval = true;
      w.budget = 1;
    },
  });

  if (s.maxBrowser) {
    if (o === "opt1" || o === "opt1p") {
      steps.push({
        who: "Max",
        title: "Let this browser sign",
        setup: true,
        screen: {
          headline: "Sign in this browser",
          body: "This browser gets its own key, registered on your voting account: saving delegates will ask your wallet for nothing.",
          button: "Sign in this browser",
        },
        popups: [
          sig(
            "User operation: addKey",
            "your voting account adds the key quest-browser-3f2a…",
            "P-256, non-extractable, kept in this browser",
          ),
          tx("EntryPoint.handleOps", "sends the operation above"),
        ],
        silent: [],
        msgs: [
          m("maxB", "maxB", "new P-256 key (WebCrypto)", "sign"),
          m("maxEOA", "ep", "handleOps([addKey])", "tx"),
          m("ep", "maxVA", "validate (owner ECDSA) → addKey", "call"),
        ],
        apply: (w) => w.keys.add("maxVA"),
      });
    } else {
      const addKey = o === "opt3";
      steps.push({
        who: "Max",
        title: "Let this browser sign",
        setup: true,
        screen: {
          headline: "Sign in this browser",
          body: "Your voting account delegates once to an account this browser controls. It holds nothing and can only hand out votes within your limits.",
          button: "Sign in this browser",
        },
        popups: [
          sig(
            "Delegation: voting account → browser account",
            "QuestVoteEnforcer: all your domains, your cap",
            "the browser can only hand out votes within this",
          ),
          ...(addKey
            ? [
                sig(
                  "User operation: addKey",
                  "your browser account adds this browser’s key",
                ),
              ]
            : []),
        ],
        silent: [],
        msgs: [
          m("maxB", "maxB", "new P-256 key (WebCrypto)", "sign"),
          m("maxB", "server", "deploy my browser account", "http"),
          m("server", "pub", "OWS signs", "sign"),
          m("pub", "maxBA", "deploy (factory), with the key", "tx"),
          ...(addKey
            ? [
                m("pub", "ep", "handleOps([addKey])", "tx"),
                m("ep", "maxBA", "validate (owner) → addKey", "call"),
              ]
            : []),
          ...publish("maxB", "link 1"),
        ],
        apply: (w) => {
          w.deployed.add("maxBA");
          w.keys.add("maxBA");
          addDelegation(w, {
            n: "1",
            from: "maxVA",
            to: "maxBA",
            label: "Max’s voting account → Max’s browser account",
          });
        },
      });
    }
  }

  const maxSigns = s.maxBrowser
    ? []
    : [
        sig(
          "Delegation to Saulo (EIP-712)",
          "delegate: Saulo",
          "QuestVoteEnforcer(Max, the collection, 0.01 TRUST per quest)",
        ),
      ];
  steps.push({
    who: "Max",
    title: "Delegate to Saulo",
    screen: {
      headline: "Choose your delegates",
      body: "Saulo · all quests · up to 0.01 TRUST per quest from your budget.",
      button: "Save delegates",
    },
    popups: maxSigns,
    silent: s.maxBrowser
      ? [
          `browser key signs the delegation (P-256) as ${maxBA ? "your browser account" : "your voting account"}`,
        ]
      : [],
    msgs: [
      m(
        "maxB",
        "maxB",
        s.maxBrowser ? "browser key signs (P-256)" : "MetaMask signs (EIP-712)",
        "sign",
      ),
      ...publish("maxB", "Max → Saulo"),
    ],
    apply: (w) => {
      addDelegation(w, {
        n: "2",
        from: maxDelegator,
        to: sauloRecv,
        label: "Max → Saulo (all quests, 0.01/quest)",
      });
      w.inbox.Saulo.push(
        "Max gave you his voice: all quests, up to 0.01 TRUST per quest.",
      );
    },
  });

  // ── Saulo ──
  const discover = (who: Who, from: string) => [
    m(device(who), "server", "connect (wallet cookie)", "http"),
    m(device(who), "indexer", "delegations to me", "read"),
    m(device(who), "dm", "verify each chain", "read"),
  ];
  steps.push({
    who: "Saulo",
    title: "Connect and see Max’s voice",
    setup: true,
    screen: {
      headline: "Voices you carry",
      body: "Connect to see who delegated to you.",
      button: "Connect wallet",
    },
    ...act(
      s,
      "Saulo",
      [connect()],
      isAgent(s, "Saulo") ? ["agent reads the indexer"] : [],
    ),
    msgs: discover("Saulo", "maxVA"),
    apply: (w) => w.connected.add("Saulo"),
  });
  if (browserRelays(s)) {
    steps.push({
      who: "Saulo",
      title: "Let his browser sign",
      setup: true,
      screen: {
        headline: "Sign in this browser",
        body: "Your browser account (derived from your wallet) gets this browser’s key: relaying and revoking will ask for nothing.",
        button: "Sign in this browser",
      },
      ...act(s, "Saulo", [
        sig(
          "User operation: addKey",
          "your browser account adds this browser’s key",
        ),
      ]),
      msgs: [
        m("sauloB", "sauloB", "new P-256 key (WebCrypto)", "sign"),
        m("sauloB", "server", "deploy + addKey", "http"),
        m("server", "pub", "OWS signs", "sign"),
        m("pub", "sauloBA", "deploy (factory)", "tx"),
        m("pub", "ep", "handleOps([addKey])", "tx"),
        m("ep", "sauloBA", "validate (owner) → addKey", "call"),
      ],
      apply: (w) => {
        w.deployed.add("sauloBA");
        w.keys.add("sauloBA");
      },
    });
  }
  if (o === "opt4") {
    steps.push({
      who: "Saulo",
      title: "Accept Max’s voice",
      screen: {
        headline: "A new voice",
        body: "Hand Max’s voice to your browser account, so you can relay it without popups.",
        button: "Accept",
      },
      ...act(s, "Saulo", [
        sig(
          "Delegation: your wallet → your browser account",
          "authority = Max’s delegation",
          "one signature per voice you receive",
        ),
      ]),
      msgs: [
        m("sauloB", "sauloB", "MetaMask signs link 2b", "sign"),
        ...publish("sauloB", "link 2b"),
      ],
      apply: (w) =>
        addDelegation(w, {
          n: "2b",
          from: "sauloEOA",
          to: "sauloBA",
          label: "Saulo’s wallet → Saulo’s browser account (Max’s voice)",
        }),
    });
  }
  if (s.relay) {
    steps.push({
      who: "Saulo",
      title: "Pass Max’s voice to Zet",
      screen: {
        headline: "Pass a voice on",
        body: "Max’s voice → Zet, same domain, same cap.",
        button: "Save relay",
      },
      ...act(
        s,
        "Saulo",
        browserRelays(s)
          ? []
          : [
              sig(
                "Relay: Max’s voice → Zet (EIP-712)",
                "authority = Max’s delegation",
                "QuestVoteEnforcer: same or narrower domain, same or lower cap",
              ),
            ],
        browserRelays(s) ? ["browser key signs the relay (P-256)"] : [],
      ),
      msgs: [
        m(
          "sauloB",
          "sauloB",
          browserRelays(s)
            ? "browser key signs (P-256)"
            : isAgent(s, "Saulo")
              ? "agent signs (OWS)"
              : "MetaMask signs (EIP-712)",
          "sign",
        ),
        ...publish("sauloB", "Saulo → Zet"),
      ],
      apply: (w) => {
        addDelegation(w, {
          n: "3",
          from: sauloRelayer,
          to: zetRecv,
          label: "Saulo → Zet (Max’s voice)",
        });
        w.inbox.Zet.push("Saulo passed Max’s voice on to you.");
      },
    });

    // ── Zet ──
    steps.push({
      who: "Zet",
      title: "Connect and see the voice",
      setup: true,
      screen: {
        headline: "Voices you carry",
        body: "Connect to see who delegated to you.",
        button: "Connect wallet",
      },
      ...act(
        s,
        "Zet",
        [connect()],
        isAgent(s, "Zet") ? ["agent reads the indexer"] : [],
      ),
      msgs: discover("Zet", "sauloEOA"),
      apply: (w) => w.connected.add("Zet"),
    });
    if (o === "opt3") {
      steps.push({
        who: "Zet",
        title: "Let his browser sign",
        setup: true,
        screen: {
          headline: "Sign in this browser",
          body: "Your browser account holds the voices you carry: give it this browser’s key.",
          button: "Sign in this browser",
        },
        ...act(s, "Zet", [
          sig(
            "User operation: addKey",
            "your browser account adds this browser’s key",
          ),
        ]),
        msgs: [
          m("zetB", "zetB", "new P-256 key (WebCrypto)", "sign"),
          m("zetB", "server", "deploy + addKey", "http"),
          m("pub", "zetBA", "deploy (factory)", "tx"),
          m("pub", "ep", "handleOps([addKey])", "tx"),
          m("ep", "zetBA", "validate (owner) → addKey", "call"),
        ],
        apply: (w) => {
          w.deployed.add("zetBA");
          w.keys.add("zetBA");
        },
      });
    }
  }

  // ── the vote ──
  const voterEOA = eoa(voter);
  const leaf = links[links.length - 1].to;
  const viaAccount = leaf.endsWith("BA");
  const checks = [...links]
    .reverse()
    .map((l) =>
      m(
        "dm",
        l.from,
        `${l.sig === "P-256" ? "isValidSignature (P-256, precompile)" : l.from.endsWith("EOA") ? "ecrecover" : "isValidSignature (owner)"} · link ${l.n}`,
        "read",
      ),
    );
  steps.push({
    who: voter,
    title: "Vote on quest #1, with Max’s voice",
    screen: {
      headline: "Quest #1 · vote",
      body: `Your split: 60% entry A · 40% entry B. You vote with your own TRUST, and for the voice you carry (Max, up to 0.01 from his budget).`,
      button: "Vote",
    },
    ...act(
      s,
      voter,
      [
        tx(
          "Your own vote",
          "MultiVault.deposit × 2 (your split)",
          "from your wallet, your TRUST",
        ),
        viaAccount
          ? tx(
              "Carried voices",
              "EntryPoint.handleOps: your browser account calls redeemDelegations",
              `chain [${links
                .map((l) => l.n)
                .reverse()
                .join(", ")}] · Max’s budget pays`,
            )
          : tx(
              "Carried voices",
              "DelegationManager.redeemDelegations",
              `chain [${links
                .map((l) => l.n)
                .reverse()
                .join(", ")}] · Max’s budget pays`,
            ),
      ],
      viaAccount ? ["browser key signs the user operation (P-256)"] : [],
    ),
    msgs: [
      m(voterEOA, "mv", "deposit × 2 (own vote)", "tx"),
      ...(viaAccount
        ? [
            m(voterEOA, "ep", "handleOps([redeem])", "tx"),
            m("ep", leaf, "validate (P-256)", "call"),
            m(leaf, "dm", "redeemDelegations([chain])", "call"),
          ]
        : [m(voterEOA, "dm", "redeemDelegations([chain])", "tx")]),
      ...checks,
      m(
        "dm",
        "qve",
        `beforeHook × ${links.length} links: domain, cap, deposit only`,
        "call",
      ),
      m("dm", "maxVA", "executeFromExecutor", "call"),
      m("maxVA", "mv", "deposit 0.01 (receiver = Max’s wallet)", "call"),
      m("mv", "maxEOA", "approval ✓ → shares to Max", "call"),
    ],
    apply: (w) => {
      w.budget -= 0.01;
      w.maxShares += 1;
      w.voterShares += 1;
      w.inbox.Max.push(
        `${voter} voted with your voice on quest #1 (0.01 TRUST from your budget).`,
      );
      if (voter === "Zet")
        w.inbox.Saulo.push("Zet voted with the voice you passed on.");
    },
  });

  // ── revocations ──
  if (s.relay) {
    const silentRevoke = browserRelays(s);
    steps.push({
      who: "Saulo",
      title: "Stop passing the voice to Zet",
      screen: {
        headline: "Your relays",
        body: "Max’s voice → Zet. Stop passing it on?",
        button: "Revoke relay",
      },
      ...act(
        s,
        "Saulo",
        silentRevoke
          ? []
          : [
              tx(
                "Revoke your relay",
                "DelegationManager.disableDelegation(relay to Zet)",
                "your wallet is its delegator: it sends this itself",
              ),
            ],
        silentRevoke ? ["browser key signs the revocation (P-256)"] : [],
      ),
      msgs: [
        ...(silentRevoke
          ? [
              m("sauloB", "server", "POST /relay-op (signed)", "http"),
              m("server", "pub", "OWS signs", "sign"),
              m("pub", "ep", "handleOps([disable])", "tx"),
              m("ep", "sauloBA", "validate (P-256)", "call"),
              m("sauloBA", "dm", "disableDelegation(link 3)", "call"),
            ]
          : [m("sauloEOA", "dm", "disableDelegation(link 3)", "tx")]),
        ...unpublish("sauloB"),
      ],
      apply: (w) => {
        revoke(w, "3");
        w.inbox.Zet.push("Saulo stopped passing Max’s voice to you.");
      },
    });
  }

  const maxRevoke: { popups: Popup[]; silent: string[]; msgs: Msg[] } =
    !s.maxBrowser
      ? {
          popups: [
            sig(
              "User operation: disableDelegation",
              "your voting account revokes Saulo",
            ),
            tx("EntryPoint.handleOps", "sends the operation above"),
          ],
          silent: [],
          msgs: [
            m("maxEOA", "ep", "handleOps([disable])", "tx"),
            m("ep", "maxVA", "validate (owner ECDSA)", "call"),
            m("maxVA", "dm", "disableDelegation(link 2)", "call"),
          ],
        }
      : o === "opt1"
        ? {
            popups: [
              tx(
                "EntryPoint.handleOps",
                "sends the revocation this browser signed",
                "you pay the gas",
              ),
            ],
            silent: ["browser key signs the revocation (P-256)"],
            msgs: [
              m("maxB", "maxB", "browser key signs (P-256)", "sign"),
              m("maxEOA", "ep", "handleOps([disable])", "tx"),
              m("ep", "maxVA", "validate (P-256)", "call"),
              m("maxVA", "dm", "disableDelegation(link 2)", "call"),
            ],
          }
        : {
            popups: [],
            silent: [
              "browser key signs the revocation (P-256)",
              "the publisher sends it and pays the gas",
            ],
            msgs: [
              m("maxB", "maxB", "browser key signs (P-256)", "sign"),
              m("maxB", "server", "POST /relay-op (signed)", "http"),
              m("server", "pub", "OWS signs", "sign"),
              m("pub", "ep", "handleOps([disable])", "tx"),
              m("ep", maxDelegator, "validate (P-256)", "call"),
              m(maxDelegator, "dm", "disableDelegation(link 2)", "call"),
            ],
          };
  steps.push({
    who: "Max",
    title: "Revoke Saulo",
    screen: {
      headline: "Your delegates",
      body: "Saulo · all quests · 0.01 per quest. Remove him?",
      button: "Remove and save",
    },
    popups: maxRevoke.popups,
    silent: maxRevoke.silent,
    msgs: [...maxRevoke.msgs, ...unpublish("maxB")],
    apply: (w) => {
      revoke(w, "2");
      w.inbox.Saulo.push("Max took his voice back.");
    },
  });
  return steps;
}

/** Every step with the world as it stands after it. */
export function worldAfter(steps: Step[], upTo: number): World {
  const w = freshWorld();
  for (let i = 0; i < upTo; i++) steps[i].apply(w);
  return w;
}

export function tally(steps: Step[], who: Who) {
  const mine = steps.filter((st) => st.who === who);
  const count = (kind: PopupKind, setup?: boolean) =>
    mine
      .filter((st) => setup === undefined || !!st.setup === setup)
      .reduce(
        (a, st) => a + st.popups.filter((p) => p.kind === kind).length,
        0,
      );
  return {
    steps: mine.length,
    connect: count("connect"),
    signatures: count("signature"),
    transactions: count("transaction"),
    setupPopups:
      count("signature", true) +
      count("transaction", true) +
      count("connect", true),
    dailyPopups: count("signature", false) + count("transaction", false),
    silent: mine.reduce((a, st) => a + st.silent.length, 0),
  };
}
