// @vitest-environment node
import {
  encodeErrorResult,
  parseAbi,
  type AbiParameter,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";

import { questVoteEnforcerErrorsAbi } from "./quest-vote-enforcer";
import { decodeRevert, revertMessage } from "./revert-messages";

const WALLET: Address = "0x1111111111111111111111111111111111111111";
const OTHER: Address = "0x2222222222222222222222222222222222222222";
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const HASH: Hex = `0x${"d1".repeat(32)}`;

const errorString = (reason: string) =>
  encodeErrorResult({
    abi: parseAbi(["error Error(string)"]),
    errorName: "Error",
    args: [reason],
  });

const enforcerError = (errorName: string, args: readonly unknown[] = []) =>
  // the names and arities come from questVoteEnforcerErrorsAbi itself
  encodeErrorResult({
    abi: questVoteEnforcerErrorsAbi,
    errorName,
    args,
  } as Parameters<typeof encodeErrorResult>[0]);

/** A plausible value of each ABI type the enforcer's errors use. */
const sample = (p: AbiParameter): unknown => {
  if (p.type === "address") return WALLET;
  if (p.type === "bytes32") return QUEST;
  if (p.type === "bytes4") return "0x12345678";
  if (p.type === "bytes") return "0x31";
  if (p.type === "bool") return true;
  return 1n;
};

const DAY = 86_400n;
/** 2026-12-08 00:00:00 UTC, a quest's start. */
const START = 1_796_688_000n;
/** 2026-12-14 23:59:59 UTC, its end. */
const END = START + 7n * DAY - 1n;

describe("revertMessage: every revert a vote or a revocation meets has a cause the user reads", () => {
  it("maps every QuestVoteEnforcer error, the Ownable2Step ones included", () => {
    for (const error of questVoteEnforcerErrorsAbi) {
      const data = enforcerError(error.name, error.inputs.map(sample));
      expect(revertMessage(data), error.name).toEqual(expect.any(String));
    }
  });

  it("says when delegated votes open, start + 3 days, or when they closed, end − 1 day (ADR 0005)", () => {
    const before = enforcerError("OutsideDelegationWindow", [
      QUEST,
      START,
      END,
      START + DAY,
    ]);
    expect(revertMessage(before)).toBe(
      "Delegated votes on this quest open on Dec 11, 2026, 00:00 UTC.",
    );
    const after = enforcerError("OutsideDelegationWindow", [
      QUEST,
      START,
      END,
      END - DAY + 1n,
    ]);
    expect(revertMessage(after)).toBe(
      "Delegated votes on this quest closed on Dec 13, 2026, 23:59 UTC.",
    );
  });

  it("names a delegation already used on the quest, a cap exceeded, a redemption by a delegate", () => {
    expect(
      revertMessage(enforcerError("DelegationAlreadyUsed", [HASH, QUEST])),
    ).toBe("This delegation was already used on this quest.");
    expect(
      revertMessage(
        enforcerError("CapExceeded", [3n * 10n ** 18n, 2n * 10n ** 18n]),
      ),
    ).toBe(
      "This vote sends 3 TRUST through a delegation capped at 2 TRUST per quest.",
    );
    expect(
      revertMessage(enforcerError("DelegateCannotRedeem", [OTHER, WALLET])),
    ).toBe(
      "A delegate only deposits: withdrawing is left to the voice’s owner.",
    );
  });

  it("names a quest outside the delegation’s domain or the collection", () => {
    expect(
      revertMessage(enforcerError("QuestNotInDomain", [QUEST, HASH])),
    ).toBe("This quest is outside the delegation’s domain.");
    expect(revertMessage(enforcerError("QuestNotInCollection", [QUEST]))).toBe(
      "This quest is not in the Intuition.box Quest collection.",
    );
  });

  it("names a schedule that does not count: no admin, not held, not a timestamp", () => {
    expect(revertMessage(enforcerError("NotAnAdmin", [OTHER]))).toBe(
      `This quest’s schedule is held by ${OTHER}, who is not a listed admin.`,
    );
    expect(revertMessage(enforcerError("ScheduleNotHeld", [HASH, OTHER]))).toBe(
      "This quest’s schedule is no longer held by an admin: delegated votes are closed until it is.",
    );
  });

  it("maps the TimestampEnforcer reasons of an expiry", () => {
    expect(
      revertMessage(errorString("TimestampEnforcer:expired-delegation")),
    ).toBe("This delegation has expired.");
    expect(
      revertMessage(errorString("TimestampEnforcer:early-delegation")),
    ).toBe("This delegation is not valid yet.");
  });

  it("maps the framework and vault errors with a cause the user can act on", () => {
    const framework = (sig: string, name: string) =>
      // one argument-less error, named by its own signature
      encodeErrorResult({ abi: parseAbi([sig]), errorName: name } as Parameters<
        typeof encodeErrorResult
      >[0]);
    expect(
      revertMessage(
        framework(
          "error CannotUseADisabledDelegation()",
          "CannotUseADisabledDelegation",
        ),
      ),
    ).toBe("This delegation was revoked.");
    expect(
      revertMessage(framework("error AlreadyDisabled()", "AlreadyDisabled")),
    ).toBe("This delegation is already revoked.");
    expect(
      revertMessage(
        framework(
          "error MultiVault_SenderNotApproved()",
          "MultiVault_SenderNotApproved",
        ),
      ),
    ).toBe(
      "The voting account is not approved on the MultiVault: its owner approves it, then retry.",
    );
    expect(
      revertMessage(
        framework(
          "error MultiVault_SlippageExceeded()",
          "MultiVault_SlippageExceeded",
        ),
      ),
    ).toBe(
      "Prices moved since the vote was prepared: review the amounts and retry.",
    );
    expect(
      revertMessage(
        framework(
          "error MultiVault_RedeemerNotApproved()",
          "MultiVault_RedeemerNotApproved",
        ),
      ),
    ).toBe(
      "The voting account only deposits for its wallet: the wallet withdraws its own positions.",
    );
    expect(
      revertMessage(
        framework(
          "error MultiVault_HasCounterStake()",
          "MultiVault_HasCounterStake",
        ),
      ),
    ).toBe(
      "The voice’s owner holds the other side of this entry: it is withdrawn before this side is staked.",
    );
  });

  it("names the vault’s minimum-deposit refusal (0xe219a6cd, ADR 0026)", () => {
    const data = encodeErrorResult({
      abi: parseAbi(["error MultiVault_DepositBelowMinimumDeposit()"]),
      errorName: "MultiVault_DepositBelowMinimumDeposit",
    });
    expect(data).toBe("0xe219a6cd");
    expect(revertMessage(data)).toBe(
      "A deposit in this vote is under the MultiVault’s minimum deposit: raise the cap or change the split.",
    );
    expect(decodeRevert(data)).toBe("MultiVault_DepositBelowMinimumDeposit");
  });

  it("names a manager link not signed by the wallet’s voting account, and a disabled delegate link (ADRs 0033, 0039)", () => {
    expect(
      revertMessage(
        enforcerError("ManagerLinkNotFromVotingAccount", [OTHER, WALLET]),
      ),
    ).toBe(
      `A manager link is signed by the wallet’s voting account, ${WALLET}, not by ${OTHER}.`,
    );
    expect(revertMessage(enforcerError("DelegateLinkDisabled", [HASH]))).toBe(
      "The delegate revoked the delegation account this delegation names: it must be signed again for the delegate’s new one.",
    );
  });

  it("names a smart-account signature refused and a key that is not a signer of the delegation account", () => {
    const bare = (sig: string, name: string) =>
      // one argument-less error, named by its own signature
      encodeErrorResult({ abi: parseAbi([sig]), errorName: name } as Parameters<
        typeof encodeErrorResult
      >[0]);
    expect(
      revertMessage(
        bare("error InvalidERC1271Signature()", "InvalidERC1271Signature"),
      ),
    ).toBe("A delegation in this chain has an invalid signature.");
    expect(revertMessage(bare("error NotASigner()", "NotASigner"))).toBe(
      "This key is not a signer of the delegation account.",
    );
  });

  describe("the EntryPoint’s refusals of a user operation (v0.7)", () => {
    const entryPointAbi = parseAbi([
      "error FailedOp(uint256 opIndex, string reason)",
      "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
    ]);
    const failedOp = (reason: string) =>
      encodeErrorResult({
        abi: entryPointAbi,
        errorName: "FailedOp",
        args: [0n, reason],
      });

    it.each([
      [
        "AA21 didn't pay prefund",
        "The account cannot pay for this operation: top up its budget and retry.",
      ],
      [
        "AA24 signature error",
        "The account refused the operation’s signature: the key that signed it is not one of its signers.",
      ],
      [
        "AA25 invalid account nonce",
        "Another operation of this account went first: retry.",
      ],
      [
        "AA20 account not deployed",
        "The account is not deployed yet: set it up, then retry.",
      ],
      [
        "AA22 expired or not due",
        "The operation expired before it was sent: retry.",
      ],
      [
        "AA13 initCode failed or OOG",
        "The account could not be deployed with this operation. Reload the page and retry.",
      ],
    ])("reads %s by its code", (reason, message) => {
      expect(revertMessage(failedOp(reason))).toBe(message);
    });

    it("leaves an AA code it does not know to the raw reason", () => {
      expect(revertMessage(failedOp("AA96 invalid aggregator"))).toBeNull();
      expect(decodeRevert(failedOp("AA96 invalid aggregator"))).toBe(
        "FailedOp(0, AA96 invalid aggregator)",
      );
    });

    it("reads a validation revert by its inner error, else as a refused validation", () => {
      const withInner = (inner: Hex) =>
        encodeErrorResult({
          abi: entryPointAbi,
          errorName: "FailedOpWithRevert",
          args: [0n, "AA23 reverted", inner],
        });
      expect(
        revertMessage(
          withInner(enforcerError("DelegationAlreadyUsed", [HASH, QUEST])),
        ),
      ).toBe("This delegation was already used on this quest.");
      expect(revertMessage(withInner("0xdeadbeef"))).toBe(
        "The account refused this operation while validating it.",
      );
    });
  });

  it("returns null when the revert speaks for itself or is unknown", () => {
    expect(revertMessage(errorString("something else"))).toBeNull();
    expect(revertMessage("0xdeadbeef")).toBeNull();
  });
});

describe("decodeRevert", () => {
  it("names an error with its arguments, an enforcer by its string, an unknown one by its selector", () => {
    expect(
      decodeRevert(enforcerError("DelegationAlreadyUsed", [HASH, QUEST])),
    ).toBe(`DelegationAlreadyUsed(${HASH}, ${QUEST})`);
    expect(
      decodeRevert(errorString("TimestampEnforcer:expired-delegation")),
    ).toBe("TimestampEnforcer:expired-delegation");
    expect(decodeRevert("0xdeadbeef")).toBe("Reverted with 0xdeadbeef");
  });
});
