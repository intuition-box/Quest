import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import {
  ATLAS,
  atlasLabels,
  countAtlasSignals,
  readAtlasAccounts,
  readAtlasRows,
  type AtlasRows,
} from "./atlas-signals";

const addr = (n: number): Address =>
  getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const [MAX, ANA, SAULO, ZET, EVE] = [1, 2, 3, 4, 5].map(addr);
const isMember = (a: string) => a === MAX || a === ANA;
const held = (...accounts: string[]) =>
  accounts.map((account_id) => ({ account_id }));
const NOBODY = { accounts: [], members: [] };

const relation = (
  predicate_id: string,
  subject: { type: string; data: string } | null,
  object: string | null,
  ...holders: string[]
) => ({
  predicate_id,
  subject,
  object: object === null ? null : { data: object },
  positions: held(...holders),
});
const attribute = (
  predicate_id: string,
  delegate: string | null,
  label: string | null,
  positions: string[],
  counter: string[] = [],
) => ({
  predicate_id,
  subject: { data: delegate },
  object: { label },
  positions: held(...positions),
  counter_positions: held(...counter),
});

describe("countAtlasSignals: relations", () => {
  it("names an attester only when the attester itself holds the triple", () => {
    const rows: AtlasRows = {
      relations: [
        // Max trusts Saulo and holds it; Eve only staked on Max's claim
        relation(ATLAS.trusts, { type: "Account", data: MAX }, SAULO, MAX, EVE),
        // Ana's claim, which Ana no longer holds
        relation(ATLAS.trusts, { type: "Account", data: ANA }, SAULO, EVE),
      ],
      attributes: [],
    };
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO].trust).toEqual({
      accounts: [MAX],
      members: [MAX],
    });
  });

  it("names every holder of the shared (I, trusts, delegate) triple, once, members first, and never the delegate itself", () => {
    const rows: AtlasRows = {
      relations: [
        relation(
          ATLAS.trusts,
          { type: "Thing", data: "ipfs://i" },
          SAULO.toLowerCase(),
          EVE,
          MAX.toLowerCase(),
          SAULO,
        ),
        relation(ATLAS.trusts, { type: "Account", data: MAX }, SAULO, MAX),
      ],
      attributes: [],
    };
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO].trust).toEqual({
      accounts: [MAX, EVE],
      members: [MAX],
    });
  });

  it("reads follow, interacted with and collaborates with the same way, each on its own", () => {
    const rows: AtlasRows = {
      relations: [
        relation(
          ATLAS.follows,
          { type: "Thing", data: "ipfs://i" },
          SAULO,
          ANA,
          EVE,
        ),
        relation(
          ATLAS.interactedWith,
          { type: "Account", data: EVE },
          SAULO,
          EVE,
        ),
        relation(
          ATLAS.collaboratesWith,
          { type: "Account", data: MAX },
          SAULO,
          MAX,
        ),
      ],
      attributes: [],
    };
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO]).toMatchObject({
      trust: NOBODY,
      follow: { accounts: [ANA, EVE], members: [ANA] },
      interacted: { accounts: [EVE], members: [] },
      collaborates: { accounts: [MAX], members: [MAX] },
    });
  });

  it("ignores rows about an account that was not asked for, that is no account, or on another predicate", () => {
    const rows: AtlasRows = {
      relations: [
        relation(ATLAS.trusts, { type: "Account", data: MAX }, EVE, MAX),
        relation(
          ATLAS.trusts,
          { type: "Thing", data: "x" },
          "ipfs://thing",
          MAX,
        ),
        relation(ATLAS.trusts, null, null),
        relation(
          `0x${"9".repeat(64)}`,
          { type: "Account", data: MAX },
          SAULO,
          MAX,
        ),
      ],
      attributes: [attribute(ATLAS.skilledIn, null, "Governance", [MAX])],
    };
    const saulo = countAtlasSignals(rows, [SAULO], isMember)[SAULO];
    expect(saulo.trust).toEqual(NOBODY);
    expect(saulo.skills).toEqual([]);
  });
});

describe("countAtlasSignals: skills and tools", () => {
  it("lists each skill with who endorses and who opposes it, Governance first, then the most endorsed", () => {
    const rows: AtlasRows = {
      relations: [],
      attributes: [
        attribute(ATLAS.skilledIn, SAULO, "Solidity", [MAX, ANA, EVE]),
        attribute(
          ATLAS.skilledIn,
          SAULO,
          "Governance",
          [MAX, EVE, SAULO],
          [ANA],
        ),
        attribute(ATLAS.skilledIn, SAULO, "Design", [SAULO]),
        attribute(ATLAS.uses, SAULO, "Foundry", [EVE]),
      ],
    };
    const saulo = countAtlasSignals(rows, [SAULO, ZET], isMember);
    expect(saulo[SAULO].skills).toEqual([
      // the delegate's own position marks the claim as its own, and is no endorsement
      {
        label: "Governance",
        for: { accounts: [MAX, EVE], members: [MAX] },
        against: { accounts: [ANA], members: [ANA] },
        claimed: true,
      },
      {
        label: "Solidity",
        for: { accounts: [MAX, ANA, EVE], members: [MAX, ANA] },
        against: NOBODY,
        claimed: false,
      },
      { label: "Design", for: NOBODY, against: NOBODY, claimed: true },
    ]);
    expect(saulo[SAULO].tools).toEqual([
      {
        label: "Foundry",
        for: { accounts: [EVE], members: [] },
        against: NOBODY,
        claimed: false,
      },
    ]);
    expect(saulo[ZET]).toEqual({
      trust: NOBODY,
      follow: NOBODY,
      interacted: NOBODY,
      collaborates: NOBODY,
      skills: [],
      tools: [],
    });
  });

  it("merges two atoms of the same label, and drops an attribute nobody holds any more", () => {
    const rows: AtlasRows = {
      relations: [],
      attributes: [
        attribute(ATLAS.skilledIn, SAULO, "governance", [MAX]),
        attribute(ATLAS.skilledIn, SAULO, "Governance ", [EVE]),
        attribute(ATLAS.skilledIn, SAULO, "Writing", []),
        attribute(ATLAS.skilledIn, SAULO, null, [MAX]),
      ],
    };
    expect(countAtlasSignals(rows, [SAULO], isMember)[SAULO].skills).toEqual([
      {
        label: "governance",
        for: { accounts: [MAX, EVE], members: [MAX] },
        against: NOBODY,
        claimed: false,
      },
    ]);
  });
});

describe("atlasLabels", () => {
  it("gives the label of each account holding an attestation, for or against", () => {
    const rows: AtlasRows = {
      relations: [
        {
          ...relation(ATLAS.trusts, { type: "Account", data: MAX }, SAULO),
          positions: [
            { account_id: MAX.toLowerCase(), account: { label: "max.eth" } },
          ],
        },
      ],
      attributes: [
        {
          ...attribute(ATLAS.uses, SAULO, "Foundry", []),
          positions: [{ account_id: EVE, account: { label: null } }],
          counter_positions: [
            { account_id: ANA, account: { label: "ana.box" } },
          ],
        },
      ],
    };
    expect(atlasLabels(rows)).toEqual({ [MAX]: "max.eth", [ANA]: "ana.box" });
  });
});

describe("readAtlasRows", () => {
  it("asks for both spellings of each address, with Atlas’s six predicates", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const rows = await readAtlasRows(
      async (_q, variables) => {
        asked.push(variables);
        return { relations: [], attributes: [] };
      },
      [SAULO, SAULO],
    );
    expect(rows).toEqual({ relations: [], attributes: [] });
    expect(asked).toHaveLength(1);
    expect(asked[0].relations).toEqual([
      ATLAS.trusts,
      ATLAS.follows,
      ATLAS.interactedWith,
      ATLAS.collaboratesWith,
    ]);
    expect(asked[0].attributes).toEqual([ATLAS.skilledIn, ATLAS.uses]);
    expect(asked[0].delegates).toEqual([
      ...new Set([SAULO, SAULO.toLowerCase()]),
    ]);
  });

  it("reads the next page while a list comes back full: the indexer returns 250 triples at most", async () => {
    const full = Array.from({ length: 250 }, () =>
      relation(ATLAS.trusts, { type: "Account", data: MAX }, SAULO, MAX),
    );
    const offsets: unknown[] = [];
    const rows = await readAtlasRows(
      async (_q, variables) => {
        offsets.push(variables.offset);
        return {
          relations: variables.offset === 0 ? full : full.slice(0, 3),
          attributes: [],
        };
      },
      [SAULO],
    );
    expect(offsets).toEqual([0, 250]);
    expect(rows.relations).toHaveLength(253);
  });

  it("rejects an answer that is not the two lists", async () => {
    await expect(
      readAtlasRows(async () => ({ relations: [{}] }), [SAULO]),
    ).rejects.toThrow(ZodError);
  });
});

describe("readAtlasAccounts", () => {
  it("lists every account with an attestation, the most attested first", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const accounts = await readAtlasAccounts(
      async (_q, variables) => (
        asked.push(variables),
        {
          relations: [
            {
              object: { data: SAULO, label: "saulo.box" },
              positions_aggregate: { aggregate: { count: 3 } },
            },
            {
              object: { data: ZET.toLowerCase(), label: null },
              positions_aggregate: { aggregate: { count: 1 } },
            },
            {
              object: { data: "not an address", label: "x" },
              positions_aggregate: { aggregate: { count: 9 } },
            },
          ],
          attributes: [
            { subject: { data: ZET, label: "zet.box" } },
            { subject: { data: SAULO, label: "saulo.box" } },
            { subject: { data: EVE, label: null } },
          ],
        }
      ),
    );
    // everyone on Intuition is followed by someone: following does not make an Atlas account
    expect(asked[0].relations).toEqual([
      ATLAS.trusts,
      ATLAS.interactedWith,
      ATLAS.collaboratesWith,
    ]);
    expect(accounts).toEqual([
      { account: SAULO, label: "saulo.box", attestations: 4 },
      { account: ZET, label: null, attestations: 2 },
      { account: EVE, label: null, attestations: 1 },
    ]);
  });
});
