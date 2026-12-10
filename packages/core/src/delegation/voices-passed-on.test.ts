import type { Hex } from "viem";
import { describe, expect, it } from "vitest";

import { countPassedOn } from "./voices-passed-on";

const h = (n: string): Hex => `0x${n.repeat(64)}`;

describe("countPassedOn: voices passed on to the delegates and kept to cast yourself (ADR 0080)", () => {
  it("counts a voice passed on when one of the wallet’s live relays names it as parent, case aside", () => {
    const voices = [{ hash: h("a") }, { hash: h("b") }, { hash: h("c") }];
    const relays = [{ parent: h("a") }, { parent: h("A") }, { parent: h("b") }];
    expect(countPassedOn(voices, relays)).toEqual({ passedOn: 2, kept: 1 });
  });

  it("keeps every voice when the wallet relays nothing", () => {
    expect(countPassedOn([{ hash: h("a") }], [])).toEqual({
      passedOn: 0,
      kept: 1,
    });
    expect(countPassedOn([], [])).toEqual({ passedOn: 0, kept: 0 });
  });
});
