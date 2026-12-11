// @vitest-environment node
import { parseEther, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { planDelegateChanges } from "./delegate-split";
import { adoptSigned } from "./save-resume";

const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const B: Address = "0xB0b0000000000000000000000000000000000002";
const C: Address = "0xC0c0000000000000000000000000000000000003";
const h = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

describe("adoptSigned: a save stopped midway resumes with what is left (PR #21 review, finding 5)", () => {
  const total = parseEther("2");
  const rows = [
    { delegate: B, percent: 50, domainId: COLLECTION },
    { delegate: C, percent: 50, domainId: COLLECTION },
  ];

  it("gives a new row the delegation the stopped save signed for it, so a retry signs only the others", () => {
    const current = [
      { hash: h(1), delegate: B, domainId: COLLECTION, cap: parseEther("1") },
    ];
    const adopted = adoptSigned({ total, rows, before: [], current });
    expect(adopted.map((r) => r.current)).toEqual([h(1), undefined]);
    const left = planDelegateChanges({ total, rows: adopted, current });
    expect(left).toEqual({
      kind: "ok",
      revoke: [],
      sign: [{ delegate: C, domainId: COLLECTION, cap: parseEther("1") }],
    });
  });

  it("leaves alone a delegation that was live before the save: the save meant to revoke it", () => {
    const current = [
      { hash: h(1), delegate: B, domainId: COLLECTION, cap: parseEther("1") },
    ];
    expect(
      adoptSigned({ total, rows, before: [h(1)], current }).map(
        (r) => r.current,
      ),
    ).toEqual([undefined, undefined]);
  });

  it("adopts only an exact match: same delegate, quests and cap", () => {
    const current = [
      { hash: h(1), delegate: B, domainId: QUEST, cap: parseEther("1") },
      { hash: h(2), delegate: C, domainId: COLLECTION, cap: parseEther("0.5") },
    ];
    expect(
      adoptSigned({ total, rows, before: [], current }).map((r) => r.current),
    ).toEqual([undefined, undefined]);
  });

  it("drops a row’s link to a delegation the stopped save already revoked, and keeps a live one", () => {
    const edited = [
      { delegate: B, percent: 50, domainId: COLLECTION, current: h(7) },
      { delegate: C, percent: 50, domainId: COLLECTION, current: h(8) },
    ];
    const current = [
      { hash: h(8), delegate: C, domainId: COLLECTION, cap: parseEther("1") },
    ];
    expect(
      adoptSigned({ total, rows: edited, before: [h(7), h(8)], current }).map(
        (r) => r.current,
      ),
    ).toEqual([undefined, h(8)]);
  });

  it("gives one signed delegation to one row only", () => {
    const twice = [
      { delegate: B, percent: 50, domainId: COLLECTION },
      { delegate: B, percent: 50, domainId: QUEST },
    ];
    const current = [
      { hash: h(1), delegate: B, domainId: COLLECTION, cap: parseEther("1") },
    ];
    expect(
      adoptSigned({ total, rows: twice, before: [], current }).map(
        (r) => r.current,
      ),
    ).toEqual([h(1), undefined]);
  });
});
