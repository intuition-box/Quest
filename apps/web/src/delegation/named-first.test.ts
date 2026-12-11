import { describe, expect, it } from "vitest";

import { namedFirst } from "./delegate-reputation";

describe("namedFirst", () => {
  it("lists the accounts that have a name before the bare addresses, each group in its order", () => {
    const names: Record<string, string> = {
      a: "0x0259...08b3",
      b: "novasko.eth",
      c: "0x1f36…FA15",
      d: "zet.box",
    };
    expect(namedFirst(["a", "b", "c", "d"], (x) => names[x])).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });
});
