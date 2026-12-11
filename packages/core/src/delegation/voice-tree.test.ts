import type { Address, Hex } from "viem";
import { describe, expect, it } from "vitest";

import { nestVoices } from "./voice-tree";

const ME: Address = "0x0000000000000000000000000000000000000e0e";
const A6: Address = "0x0000000000000000000000000000000000000006";
const A7: Address = "0x0000000000000000000000000000000000000007";
const A8: Address = "0x0000000000000000000000000000000000000008";
const A5: Address = "0x0000000000000000000000000000000000000005";

/** A voice the wallet carries, through every wallet of `chain` (owner first, the wallet last). */
const voice = (n: string, chain: Address[]) => ({
  hash: `0x${n.repeat(64)}` as Hex,
  owner: chain[0],
  chain,
});

describe("nestVoices: a relayed voice sits under the wallet it comes through (PR #35 review)", () => {
  it("nests account 6’s voice under account 7, which delegates to the wallet directly too", () => {
    const own7 = voice("1", [A7, ME]);
    const from6 = voice("2", [A6, A7, ME]);
    expect(nestVoices([from6, own7])).toEqual([
      {
        address: A7,
        voices: [own7],
        through: [{ address: A6, voices: [from6], through: [] }],
      },
    ]);
  });

  it("keeps a carrier with no voice of its own as a node holding only what it relays", () => {
    const from6 = voice("2", [A6, A7, ME]);
    expect(nestVoices([from6])).toEqual([
      {
        address: A7,
        voices: [],
        through: [{ address: A6, voices: [from6], through: [] }],
      },
    ]);
  });

  it("nests one level per relay on a longer chain, and keeps direct voices at the top in order", () => {
    const own8 = voice("3", [A8, ME]);
    const from5 = voice("4", [A5, A6, A7, ME]);
    const own7 = voice("1", [A7, ME]);
    expect(nestVoices([own8, from5, own7])).toEqual([
      { address: A8, voices: [own8], through: [] },
      {
        address: A7,
        voices: [own7],
        through: [
          {
            address: A6,
            voices: [],
            through: [{ address: A5, voices: [from5], through: [] }],
          },
        ],
      },
    ]);
  });

  it("groups two voices of one owner (two domains) in one node, addresses compared without case", () => {
    const every = voice("1", [A7, ME]);
    const oneQuest = voice("5", [
      "0x000000000000000000000000000000000000000A",
      ME,
    ]);
    const every10 = voice("6", [
      "0x000000000000000000000000000000000000000a",
      ME,
    ]);
    expect(nestVoices([every, oneQuest, every10])).toEqual([
      { address: A7, voices: [every], through: [] },
      {
        address: "0x000000000000000000000000000000000000000A",
        voices: [oneQuest, every10],
        through: [],
      },
    ]);
  });
});
