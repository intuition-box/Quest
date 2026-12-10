import { describe, expect, it } from "vitest";

import {
  choiceAdvice,
  clearChoice,
  equalShareText,
  readChoice,
  rowsFromChoice,
  toggleDelegate,
  writeChoice,
} from "./onboarding-choice";

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000b2";
const C = "0x00000000000000000000000000000000000000C3";
const COLLECTION = `0x${"11".repeat(32)}` as const;

function memoryStore() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    items,
  };
}

describe("choiceAdvice: 5 to 10 delegates recommended", () => {
  it("places a count against the recommendation", () => {
    expect([0, 1, 4, 5, 10, 11].map(choiceAdvice)).toEqual([
      "none",
      "few",
      "few",
      "recommended",
      "recommended",
      "many",
    ]);
  });
});

describe("toggleDelegate", () => {
  it("adds last, removes when already chosen, whatever the casing", () => {
    const one = toggleDelegate([], A);
    const two = toggleDelegate(one, B);
    expect(two).toHaveLength(2);
    expect(toggleDelegate(two, A.toLowerCase() as typeof A)).toEqual([two[1]]);
  });
});

describe("equalShareText", () => {
  it("gives the starting share of each delegate", () => {
    expect(equalShareText(5)).toBe("20 %");
    expect(equalShareText(7)).toBe("14.28 %");
    expect(equalShareText(0)).toBe("");
  });
});

describe("the choice kept in the browser", () => {
  it("reads back what was written, in order", () => {
    const store = memoryStore();
    const chosen = toggleDelegate(toggleDelegate([], B), A);
    writeChoice(store, chosen);
    expect(readChoice(store)).toEqual(chosen);
  });

  it("drops what is not an address and what is listed twice", () => {
    const store = memoryStore();
    store.setItem(
      "quest:onboarding:delegates",
      JSON.stringify([A, "nope", 3, A.toLowerCase()]),
    );
    expect(readChoice(store)).toHaveLength(1);
  });

  it("reads nothing from a broken or missing storage", () => {
    const store = memoryStore();
    store.setItem("quest:onboarding:delegates", "{oops");
    expect(readChoice(store)).toEqual([]);
    expect(readChoice(null)).toEqual([]);
  });

  it("is removed once cleared", () => {
    const store = memoryStore();
    writeChoice(store, toggleDelegate([], A));
    clearChoice(store);
    expect(store.items.size).toBe(0);
  });
});

describe("rowsFromChoice", () => {
  it("splits every quest equally between the chosen delegates", () => {
    const chosen = toggleDelegate(toggleDelegate(toggleDelegate([], A), B), C);
    const rows = rowsFromChoice(chosen, COLLECTION);
    expect(rows.map((r) => r.percent)).toEqual([33.33, 33.33, 33.34]);
    expect(rows.every((r) => r.domainId === COLLECTION)).toBe(true);
  });

  it("leaves the wallet itself out", () => {
    const chosen = toggleDelegate(toggleDelegate([], A), B);
    const rows = rowsFromChoice(
      chosen,
      COLLECTION,
      A.toLowerCase() as typeof A,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].percent).toBe(100);
  });
});
