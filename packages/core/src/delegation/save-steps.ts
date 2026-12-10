import type { Address, Hex } from "viem";

import type { DelegateToSign } from "./delegate-split";
import type { LiveRelay, RelayToSign } from "./relay-plan";

/**
 * The steps saving "My delegates" runs, in the order the hook runs them
 * (`useMyDelegations.save`): one revocation of the changed delegations, each
 * new delegation, each outdated relay revoked, each new relay. The profile
 * shows them before and while they run, with what each one signs; the hook
 * reports progress against the same ids.
 */

export type SaveStepId =
  | "revoke"
  | `sign:${number}`
  | `revoke-relay:${number}`
  | `relay:${number}`;

export type SaveStepKind = "revoke" | "sign" | "revoke-relay" | "relay";

export type SaveStep = {
  id: SaveStepId;
  kind: SaveStepKind;
  /** The delegate it concerns (for a revocation of several: none). */
  delegate?: Address;
  /** For a relay: whose voice it passes on. */
  owner?: Address;
  domainId?: Hex;
  cap?: bigint;
  /** For the revocation: each delegation it disables. */
  revoked?: Array<{ delegate: Address; domainId: Hex; cap: bigint }>;
  /** Wallet signature popups, then transaction popups at most. */
  signatures: number;
  transactions: number;
};

/**
 * The transactions a step can send:
 * - `atoms`: MultiVault `createAtoms`, the delegation atom (its pinned file) and, if missing, the delegate's account atom;
 * - `triple`: MultiVault `createTriples`, `(delegation, delegates to, delegate)`, which is how the delegate finds it;
 * - `handle-ops`: EntryPoint `handleOps`, sending an account's signed operation: the wallet for its voting account, this browser's key for its delegation account;
 * - `disable`: DelegationManager `disableDelegation`, the wallet revoking a relay it signed.
 */
export type TxPart = "atoms" | "triple" | "handle-ops" | "disable";

/** Progress of one step, as the hook reports it. */
export type SaveProgressEvent =
  | { phase: "signature"; by?: "browser" } // a signature popup is open, or this browser's key signs (ADR 0028)
  | { phase: "pin" } // the signed delegation is being pinned to IPFS
  | { phase: "publisher" } // sent to the Quest publisher, which verifies and publishes it (ADR 0027)
  | { phase: "self-publish"; reason: string } // the publisher is unavailable: the wallet publishes it
  // what publishing still needs: a part already on Intuition is skipped
  | {
      phase: "publish-plan";
      atoms: Array<"delegation" | "account"> | null;
      triple: boolean;
    }
  | { phase: "transaction"; part: TxPart } // its wallet popup is open
  | { phase: "confirming"; part: TxPart; hash: Hex }
  | { phase: "done" };

export type SaveProgress = (id: SaveStepId, event: SaveProgressEvent) => void;

/** The save plan, as `planSave` returns it when valid. */
export type SavePlanForSteps = {
  revoke: ReadonlyArray<{ delegate: Address; domainId: Hex; cap: bigint }>;
  sign: readonly DelegateToSign[];
  revokeRelays: readonly LiveRelay[];
  signRelays: readonly RelayToSign[];
};

/**
 * The steps of `plan`, in run order. `ownerOf` names the owner of a carried
 * voice from its hash (the relay's parent), when known.
 */
export function saveSteps(
  plan: SavePlanForSteps,
  ownerOf: (voiceHash: Hex) => Address | undefined,
  /**
   * A Quest publisher shares new delegations and relays: they ask for no
   * transaction (ADR 0027). This browser's key signs what the voting account
   * signs, the delegations and the revocation: no signature popup (ADR 0028).
   * Through the delegation account (`manager`), the DA's browser key signs
   * every delegation and relay and sends every revocation as a user
   * operation of its own: only the sharing may ask the wallet (step 5).
   */
  {
    publisher = false,
    browserKey = false,
    manager = false,
  }: { publisher?: boolean; browserKey?: boolean; manager?: boolean } = {},
): SaveStep[] {
  const accountSignature = browserKey || manager ? 0 : 1;
  const relaySignature = manager ? 0 : 1;
  const revocation = manager ? 0 : 1;
  const share = publisher ? 0 : 2;
  const steps: SaveStep[] = [];
  if (plan.revoke.length > 0) {
    steps.push({
      id: "revoke",
      kind: "revoke",
      revoked: plan.revoke.map(({ delegate, domainId, cap }) => ({
        delegate,
        domainId,
        cap,
      })),
      // the voting account's user operation, then handleOps; through the DA, the key's own operations
      signatures: accountSignature,
      transactions: revocation,
    });
  }
  plan.sign.forEach((d, i) => {
    steps.push({
      id: `sign:${i}`,
      kind: "sign",
      delegate: d.delegate,
      domainId: d.domainId,
      cap: d.cap,
      signatures: accountSignature,
      transactions: share,
    });
  });
  plan.revokeRelays.forEach((r, i) => {
    steps.push({
      id: `revoke-relay:${i}`,
      kind: "revoke-relay",
      delegate: r.delegate,
      owner: ownerOf(r.parent),
      domainId: r.domainId,
      cap: r.cap,
      signatures: 0,
      transactions: revocation,
    });
  });
  plan.signRelays.forEach((r, i) => {
    steps.push({
      id: `relay:${i}`,
      kind: "relay",
      delegate: r.delegate,
      owner: ownerOf(r.parent),
      domainId: r.domainId,
      cap: r.cap,
      signatures: relaySignature,
      transactions: share,
    });
  });
  return steps;
}
