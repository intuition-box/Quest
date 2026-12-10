import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";

import type { AtlasSignals, Attribute, Who } from "./atlas-signals";
import {
  NO_FILTERS,
  byTrust,
  filterCount,
  filterOptions,
  passesFilters,
  toggled,
} from "./delegate-filters";

const A: Address = getAddress(`0x${"1".padStart(40, "0")}`);
const who = (n: number): Who => ({
  accounts: Array.from({ length: n }, () => A),
  members: [],
});
const attr = (label: string): Attribute => ({
  label,
  for: who(1),
  against: who(0),
  claimed: false,
});
const atlas = (p: {
  trust?: number;
  follow?: number;
  skills?: string[];
  tools?: string[];
}): AtlasSignals => ({
  trust: who(p.trust ?? 0),
  follow: who(p.follow ?? 0),
  interacted: who(0),
  collaborates: who(0),
  skills: (p.skills ?? []).map(attr),
  tools: (p.tools ?? []).map(attr),
});

const ZET = atlas({
  trust: 3,
  follow: 9,
  skills: ["Engineering", "Product"],
  tools: ["Claude"],
});
const MAX = atlas({ trust: 1, tools: ["Claude", "Hardhat"] });
const ANA = atlas({ follow: 2, skills: ["Product"] });

describe("filterOptions", () => {
  it("counts the accounts behind each value, the most common first", () => {
    const options = filterOptions([ZET, MAX, ANA, undefined]);
    // where each slider ends: the most people behind the relation on one account
    expect(options.proof).toEqual([
      { value: "trust", max: 3 },
      { value: "follow", max: 9 },
      { value: "interacted", max: 0 },
      { value: "collaborates", max: 0 },
    ]);
    expect(options.skills).toEqual([
      { value: "Product", accounts: 2 },
      { value: "Engineering", accounts: 1 },
    ]);
    expect(options.tools).toEqual([
      { value: "Claude", accounts: 2 },
      { value: "Hardhat", accounts: 1 },
    ]);
  });
});

describe("passesFilters", () => {
  it("lets everyone through with nothing ticked, an account Atlas ignores included", () => {
    expect(passesFilters(undefined, NO_FILTERS)).toBe(true);
    expect(
      passesFilters(undefined, {
        ...NO_FILTERS,
        proof: { ...NO_FILTERS.proof, trust: 1 },
      }),
    ).toBe(false);
  });

  it("asks for every minimum of social proof", () => {
    const trusted = { ...NO_FILTERS, proof: { ...NO_FILTERS.proof, trust: 1 } };
    expect([ZET, MAX, ANA].map((a) => passesFilters(a, trusted))).toEqual([
      true,
      true,
      false,
    ]);
    const more = {
      ...NO_FILTERS,
      proof: { ...NO_FILTERS.proof, trust: 2, follow: 5 },
    };
    expect([ZET, MAX, ANA].map((a) => passesFilters(a, more))).toEqual([
      true,
      false,
      false,
    ]);
    expect(filterCount(more)).toBe(2);
  });

  it("takes one of the skills ticked, and narrows with a tool", () => {
    const skills = { ...NO_FILTERS, skills: ["Engineering", "Product"] };
    expect([ZET, MAX, ANA].map((a) => passesFilters(a, skills))).toEqual([
      true,
      false,
      true,
    ]);
    expect(
      [ZET, MAX, ANA].map((a) =>
        passesFilters(a, { ...skills, tools: ["Claude"] }),
      ),
    ).toEqual([true, false, false]);
  });
});

describe("toggled", () => {
  it("adds a value, and takes it out when it is there", () => {
    expect(toggled(["a"], "b")).toEqual(["a", "b"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("byTrust", () => {
  it("puts the most trusted first, equal accounts in the order they came", () => {
    const NOBODY = atlas({});
    expect(byTrust([ANA, MAX, undefined, ZET, NOBODY], (a) => a)).toEqual([
      ZET,
      MAX,
      ANA,
      undefined,
      NOBODY,
    ]);
  });
});
