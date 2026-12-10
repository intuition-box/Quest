// @vitest-environment node
import type { Address } from "viem";
import { beforeAll, describe, expect, it } from "vitest";

import * as world from "../test/manager-world";
import {
  listSignedByThroughManager,
  type PublishedContext,
} from "./published-delegations";
import type { SignedDelegation } from "./signing";

describe("listSignedByThroughManager: what a wallet signed, whatever its signature now (ADR 0057)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;
  let aToB: SignedDelegation;
  let bToC: SignedDelegation;

  beforeAll(async () => {
    [a, b, c] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
    ]);
    aToB = await world.delegate(a, b);
    bToC = await world.relay(b, aToB, c);
  });

  // no member's DM answers ERC-1271 here: every signature reads as void, as after a lost key
  const ctx = (
    rows: world.Row[],
    publisher: Address | null = null,
  ): PublishedContext => ({
    gql: world.indexer(rows),
    client: world.chainReads([]).client,
    config: world.CONFIG,
    predicateId: world.PREDICATE,
    managerPredicateId: world.MANAGER_PREDICATE,
    publisher,
  });

  it("lists the delegations and relays the wallet published, with their contents and date, even void", async () => {
    const mine = world.row(world.publication("delegation", a, b, aToB), {
      at: "2026-12-05T10:00:00+00:00",
    });
    const byPublisher = world.row(world.publication("relay", b, c, bToC), {
      creator: world.PUBLISHER,
      at: "2026-12-05T11:00:00+00:00",
    });
    const link = world.row(world.publication("manager-link", a, a, a.link));
    const listed = await listSignedByThroughManager(
      ctx([mine, byPublisher, link], world.PUBLISHER),
      a.wallet,
    );
    expect(listed).toEqual([
      {
        publication: world.publication("delegation", a, b, aToB),
        tripleId: mine.tripleId,
        publishedAt: "2026-12-05T10:00:00+00:00",
      },
    ]);
    const relays = await listSignedByThroughManager(
      ctx([mine, byPublisher], world.PUBLISHER),
      b.wallet,
    );
    expect(relays.map((r) => r.publication.delegation.hash)).toEqual([
      bToC.hash,
    ]);
  });

  it("leaves out a row someone else published in the wallet’s name", async () => {
    const forged = world.row(world.publication("delegation", a, b, aToB), {
      creator: c.wallet,
    });
    expect(await listSignedByThroughManager(ctx([forged]), a.wallet)).toEqual(
      [],
    );
  });
});
