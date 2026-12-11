// @vitest-environment node
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";

import { findCycle } from "./cycles";

const A = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const B = getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
const C = getAddress("0xcccccccccccccccccccccccccccccccccccccccc");
const D = getAddress("0xdddddddddddddddddddddddddddddddddddddddd");
const E = getAddress("0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");

describe("findCycle: the app warns before signing a delegation that closes a cycle (ADR 0004)", () => {
  it("finds the cycle A → B → C → A that C → A would close, as a path", () => {
    const edges = [
      { from: A, to: B },
      { from: B, to: C },
    ];
    expect(findCycle(edges, { from: C, to: A })).toEqual({
      cycle: true,
      path: [C, A, B, C],
    });
  });

  it("finds none when the delegate does not lead back to the delegator", () => {
    const edges = [
      { from: A, to: B },
      { from: B, to: C },
    ];
    expect(findCycle(edges, { from: C, to: D })).toEqual({ cycle: false });
    expect(findCycle(edges, { from: A, to: C })).toEqual({ cycle: false });
  });

  it("finds the direct cycle A → B → A", () => {
    expect(findCycle([{ from: A, to: B }], { from: B, to: A })).toEqual({
      cycle: true,
      path: [B, A, B],
    });
  });

  it("reads addresses in any case and returns them checksummed", () => {
    const edges = [
      {
        from: A.toLowerCase() as typeof A,
        to: B.toUpperCase().replace("0X", "0x") as typeof B,
      },
    ];
    expect(
      findCycle(edges, { from: B.toLowerCase() as typeof B, to: A }),
    ).toEqual({ cycle: true, path: [B, A, B] });
  });

  it("returns the shortest way back when there are several", () => {
    const edges = [
      { from: A, to: B },
      { from: B, to: C },
      { from: C, to: D },
      { from: A, to: E },
      { from: E, to: C },
      { from: B, to: D },
    ];
    expect(findCycle(edges, { from: D, to: A })).toEqual({
      cycle: true,
      path: [D, A, B, D],
    });
  });

  it("terminates on a graph that already holds a cycle elsewhere", () => {
    const edges = [
      { from: A, to: B },
      { from: B, to: A },
      { from: C, to: D },
    ];
    expect(findCycle(edges, { from: D, to: A })).toEqual({ cycle: false });
  });

  it("treats a delegation to oneself as a cycle", () => {
    expect(findCycle([], { from: A, to: A })).toEqual({
      cycle: true,
      path: [A, A],
    });
  });
});
