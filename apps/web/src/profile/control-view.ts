/** The accounts of the dashboard; the agent is shown but not built. */
export type AccountId = "wallet" | "browser" | "agent" | "voting" | "manager";

/** One account that has a hold on the focused one, and how. */
export type ControlChip = {
  account: AccountId;
  label: string;
  /** What it does to the focused account: "owns", "signs"… */
  verb: string;
  /** False for what is not in place yet: drawn dashed. */
  live: boolean;
};

export type ControlView = {
  /** The focused account's name, or "Control" with none. */
  title: string;
  chips: ControlChip[];
  text: string;
  /** The accounts lit along with the focused one. */
  related: AccountId[];
  /** Whether the voting account's delegation to the delegation account is lit. */
  link: boolean;
};

export type ControlFacts = {
  /** The delegation account exists. */
  manager: boolean;
  /** The wallet was removed from the delegation account's signers by a browser key. */
  takenOver: boolean;
  /** The delegation account's browser keys. */
  keys: number;
};

/** The delegation account's signers: its browser keys, and the wallet unless it was removed. */
export const signerCount = ({ takenOver, keys }: ControlFacts) =>
  keys + (takenOver ? 0 : 1);

/**
 * The delegation account's signing policy, "1 of 3": it is a multisig whose threshold
 * is one (ADR 0032), so any one of its signers is enough.
 */
export const policyOf = (facts: ControlFacts) =>
  `1 of ${signerCount(facts).toString()}`;

const keysLabel = (keys: number) =>
  keys === 1 ? "1 browser key" : `${keys.toString()} browser keys`;

/**
 * What the control band says and lights for the account under the pointer or
 * the focus (ADR 0097): who has a hold on it, and what that hold allows.
 */
export function controlView(
  focus: AccountId | null,
  facts: ControlFacts,
): ControlView {
  const { manager, takenOver, keys } = facts;
  const signers = signerCount(facts);
  const policy: ControlChip = {
    account: "manager",
    label: "Multisig",
    verb: policyOf(facts),
    live: true,
  };
  const wallet = (verb: string, live = true): ControlChip => ({
    account: "wallet",
    label: "Your wallet",
    verb,
    live,
  });
  const browser: ControlChip = {
    account: "browser",
    label: keys > 0 ? keysLabel(keys) : "Browser keys",
    verb: keys === 1 ? "signs" : "sign",
    live: keys > 0,
  };
  const agent: ControlChip = {
    account: "agent",
    label: "Agent",
    verb: "later",
    live: false,
  };

  switch (focus) {
    case null:
      return {
        title: "Control",
        chips: [],
        text: "Your wallet owns the voting account and signs for the delegation account. Each browser key signs for the delegation account too. Point at an account to see who controls it.",
        related: [],
        link: false,
      };
    case "voting":
      return {
        title: "Voting account",
        chips: [wallet("owns")],
        text: "Only your wallet controls it. It funds it, withdraws from it, and can cut its link to the delegation account at any time. No browser key can take anything out.",
        related: ["wallet"],
        link: false,
      };
    case "manager":
      if (!manager)
        return {
          title: "Delegation account",
          chips: [wallet("will sign", false), { ...browser, live: false }],
          text: "Not created yet. Once set up, your wallet and this browser’s key sign for it: delegations, relays and your own votes.",
          related: ["wallet", "browser"],
          link: false,
        };
      if (takenOver)
        return {
          title: "Delegation account",
          chips: [policy, wallet("removed", false), browser],
          text: `A multisig that needs 1 signature out of its ${signers.toString()} ${signers === 1 ? "signer" : "signers"}. Your wallet is no longer one of them: a browser key removed it. Your wallet still owns the voting account and can cut the link by revoking everything.`,
          related: ["browser"],
          link: true,
        };
      return {
        title: "Delegation account",
        chips: [policy, wallet("signs"), browser, agent],
        text: `A multisig that needs 1 signature out of its ${signers.toString()} signers: your wallet or any browser key acts alone, which is why this browser votes without a popup. Each signer can sign delegations and relays, cast your votes, and add or remove a signer. Through the voting account’s link it can only stake on votes: it cannot withdraw.`,
        related: ["wallet", "browser"],
        link: true,
      };
    case "wallet":
      return {
        title: "Your wallet",
        chips: [
          {
            account: "voting",
            label: "Voting account",
            verb: "owned",
            live: true,
          },
          {
            account: "manager",
            label: "Delegation account",
            verb: takenOver ? "removed" : "signed for",
            live: manager && !takenOver,
          },
        ],
        text: "It owns the voting account: only it withdraws and revokes everything. It also signs for the delegation account, with a popup each time.",
        related: takenOver ? ["voting"] : ["voting", "manager"],
        link: false,
      };
    case "browser":
      return {
        title: "Browser account",
        chips: [
          {
            account: "manager",
            label: "Delegation account",
            verb: "signed for",
            live: manager && keys > 0,
          },
        ],
        text: "Its keys sign for the delegation account without a wallet popup: delegations, relays and your votes. They have no hold on the voting account itself: they cannot withdraw.",
        related: ["manager"],
        link: false,
      };
    case "agent":
      return {
        title: "Agent account",
        chips: [
          {
            account: "manager",
            label: "Delegation account",
            verb: "later",
            live: false,
          },
        ],
        text: "Not available yet. An agent will sign for the delegation account under the rules you set.",
        related: ["manager"],
        link: false,
      };
  }
}
