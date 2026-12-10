import { renderHook } from "@testing-library/react";
import { getAddress, type Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import { usePeople } from "./use-people";

const M = getAddress("0xa0a0000000000000000000000000000000000001");
const V = getAddress("0xb0b0000000000000000000000000000000000002");
const X = getAddress("0xc0c0000000000000000000000000000000000003");
const read = vi.fn<(accounts: string[]) => void>();

vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [M], isLoading: false, error: null }),
}));
vi.mock("@/delegation/use-delegate-candidates", () => ({
  useDelegateCandidates: () => ({
    candidates: [
      { account: M, label: "m.box", quests: 0, member: true, attestations: 3 },
      {
        account: V,
        label: "0xb0b0000000000000000000000000000000000002",
        quests: 5,
        member: false,
        attestations: 0,
      },
    ],
    memberCount: 1,
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/delegation/use-delegate-reputation", () => ({
  useDelegateReputation: ({ delegates }: { delegates: Address[] }) => {
    read(delegates);
    return {
      of: (a: string) => ({
        carried: undefined,
        atlas: undefined,
        names: { who: a },
      }),
      isLoading: false,
    };
  },
}));
vi.mock("./use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: (a: string) => (a === V ? "v.eth" : a.slice(0, 6)),
    hasName: (a: string) => a === V,
  }),
}));

describe("usePeople (ADR 0084)", () => {
  it("reads the reputation of the whole list at once and describes each person as the delegate card needs", () => {
    const { result } = renderHook(() => usePeople([M, V, X]));
    expect(read).toHaveBeenCalledWith([M, V, X]);
    // a name from Atlas or from Intuition; none, and the card writes the address
    expect([M, V, X].map(result.current.named)).toEqual([true, true, false]);
    expect(result.current.memberCount).toBe(1);
    // the Atlas label first, a member marked
    expect(result.current.of(M)).toMatchObject({
      account: M,
      name: "m.box",
      member: true,
      quests: 0,
    });
    // an address as label is no name: the Intuition name, and the quests it voted on
    expect(result.current.of(V)).toMatchObject({
      name: "v.eth",
      member: false,
      quests: 5,
    });
    // unknown to the candidates: no vote counted, its reputation still read
    expect(result.current.of(X)).toMatchObject({
      quests: 0,
      reputation: { names: { who: X } },
    });
  });
});
