import type { Address, Hex } from "viem";
import { describe, expect, it } from "vitest";

import { saveSteps } from "./save-steps";

const zet = "0x00000000000000000000000000000000000000a1" as Address;
const saulo = "0x00000000000000000000000000000000000000a2" as Address;
const max = "0x00000000000000000000000000000000000000a3" as Address;
const every = `0x${"c".repeat(64)}` as Hex;
const quest5 = `0x${"5".repeat(64)}` as Hex;
const voice = `0x${"f".repeat(64)}` as Hex;
const oldRelay = `0x${"e".repeat(64)}` as Hex;

describe("saveSteps", () => {
  it("is empty when nothing changes", () => {
    expect(
      saveSteps(
        { revoke: [], sign: [], revokeRelays: [], signRelays: [] },
        () => undefined,
      ),
    ).toEqual([]);
  });

  it("lists the steps in the order save runs them, with what each asks the wallet for", () => {
    const steps = saveSteps(
      {
        revoke: [{ delegate: zet, domainId: every, cap: 2n }],
        sign: [
          { delegate: zet, domainId: every, cap: 1n },
          { delegate: saulo, domainId: quest5, cap: 1n },
        ],
        revokeRelays: [
          {
            hash: oldRelay,
            parent: voice,
            delegate: zet,
            domainId: every,
            cap: 3n,
          },
        ],
        signRelays: [
          { parent: voice, delegate: saulo, domainId: every, cap: 1n },
        ],
      },
      (h) => (h === voice ? max : undefined),
    );

    expect(steps.map((s) => s.id)).toEqual([
      "revoke",
      "sign:0",
      "sign:1",
      "revoke-relay:0",
      "relay:0",
    ]);
    expect(steps[0]).toMatchObject({
      kind: "revoke",
      revoked: [{ delegate: zet, domainId: every, cap: 2n }],
      signatures: 1,
      transactions: 1,
    });
    expect(steps[2]).toMatchObject({
      kind: "sign",
      delegate: saulo,
      domainId: quest5,
      cap: 1n,
      signatures: 1,
      transactions: 2,
    });
    expect(steps[3]).toMatchObject({
      kind: "revoke-relay",
      owner: max,
      delegate: zet,
      signatures: 0,
      transactions: 1,
    });
    expect(steps[4]).toMatchObject({
      kind: "relay",
      owner: max,
      delegate: saulo,
      signatures: 1,
      transactions: 2,
    });
  });

  it("asks no transaction to share a delegation or relay when a Quest publisher shares it (ADR 0027)", () => {
    const steps = saveSteps(
      {
        revoke: [{ delegate: zet, domainId: every, cap: 2n }],
        sign: [{ delegate: zet, domainId: every, cap: 1n }],
        revokeRelays: [
          {
            hash: oldRelay,
            parent: voice,
            delegate: zet,
            domainId: every,
            cap: 3n,
          },
        ],
        signRelays: [
          { parent: voice, delegate: saulo, domainId: every, cap: 1n },
        ],
      },
      () => undefined,
      { publisher: true },
    );
    expect(steps.map((s) => [s.id, s.signatures, s.transactions])).toEqual([
      ["revoke", 1, 1],
      ["sign:0", 1, 0],
      ["revoke-relay:0", 0, 1],
      ["relay:0", 1, 0],
    ]);
  });

  it("asks no signature for what the voting account signs when this browser’s key signs it (ADR 0028)", () => {
    const steps = saveSteps(
      {
        revoke: [{ delegate: zet, domainId: every, cap: 2n }],
        sign: [{ delegate: zet, domainId: every, cap: 1n }],
        revokeRelays: [],
        signRelays: [
          { parent: voice, delegate: saulo, domainId: every, cap: 1n },
        ],
      },
      () => undefined,
      { publisher: true, browserKey: true },
    );
    // a relay is the wallet's own signature: the key cannot sign it
    expect(steps.map((s) => [s.id, s.signatures, s.transactions])).toEqual([
      ["revoke", 0, 1],
      ["sign:0", 0, 0],
      ["relay:0", 1, 0],
    ]);
  });

  it("through the delegation manager, asks no wallet popup but the sharing: the browser key signs and sends every step (step 5)", () => {
    const plan = {
      revoke: [{ delegate: zet, domainId: every, cap: 2n }],
      sign: [{ delegate: saulo, domainId: quest5, cap: 1n }],
      revokeRelays: [
        {
          hash: oldRelay,
          parent: voice,
          delegate: zet,
          domainId: every,
          cap: 3n,
        },
      ],
      signRelays: [
        { parent: voice, delegate: saulo, domainId: every, cap: 1n },
      ],
    };
    const own = saveSteps(plan, () => undefined, { manager: true });
    expect(own.map((s) => [s.id, s.signatures, s.transactions])).toEqual([
      ["revoke", 0, 0],
      ["sign:0", 0, 2],
      ["revoke-relay:0", 0, 0],
      ["relay:0", 0, 2],
    ]);
    const shared = saveSteps(plan, () => undefined, {
      manager: true,
      publisher: true,
    });
    expect(
      shared.every((s) => s.signatures === 0 && s.transactions === 0),
    ).toBe(true);
  });

  it("leaves the owner unknown when the voice is not carried any more", () => {
    const [step] = saveSteps(
      {
        revoke: [],
        sign: [],
        revokeRelays: [],
        signRelays: [
          { parent: voice, delegate: saulo, domainId: every, cap: 1n },
        ],
      },
      () => undefined,
    );
    expect(step.owner).toBeUndefined();
  });
});
