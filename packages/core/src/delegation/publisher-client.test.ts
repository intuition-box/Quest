// @vitest-environment node
import { ROOT_AUTHORITY } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import type { Address, Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import {
  decodeManagerPublication,
  type ManagerPublication,
} from "./publication";
import { askPublisher, askUnpublish } from "./publisher-client";

const wallet: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const delegation = {
  delegate: "0x00000000000000000000000000000000000000d1" as Address,
  delegator: "0x00000000000000000000000000000000000000a1" as Address,
  authority: ROOT_AUTHORITY as Hex, // the SDK types its root authority as a plain string
  caveats: [
    {
      enforcer: "0x00000000000000000000000000000000000000e1" as Address,
      terms: "0x12" as Hex,
      args: "0x" as Hex,
    },
  ],
  salt: `0x${"01".repeat(32)}` as Hex,
  signature: `0x${"11".repeat(65)}` as Hex,
};
const publication: ManagerPublication = {
  chainId: 13579,
  kind: "manager-link",
  from: wallet,
  to: wallet,
  delegation: { ...delegation, hash: getDelegationHashOffchain(delegation) },
};
const TRIPLE: Hex = `0x${"ab".repeat(32)}`;
const TX: Hex = `0x${"cd".repeat(32)}`;

const reply = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status }),
  );

describe("the Quest publisher, asked from the app (ADR 0027)", () => {
  it("sends the v2 payload and reads what it published", async () => {
    const fetchFn = reply(200, {
      publisher: wallet,
      tripleId: TRIPLE,
      atoms: ["delegation"],
      triple: true,
      transactions: [{ part: "atoms", hash: TX }],
    });
    const outcome = await askPublisher(publication, fetchFn);
    expect(outcome).toEqual({
      kind: "published",
      tripleId: TRIPLE,
      atoms: ["delegation"],
      triple: true,
      transactions: [{ part: "atoms", hash: TX }],
    });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]; // the call's two arguments
    expect(url).toBe("/resources/publish-delegation");
    const body = JSON.parse(init.body as string) as {
      payload: string;
      version: number;
    };
    expect(body.version).toBe(2);
    expect(decodeManagerPublication(body.payload)?.delegation.hash).toBe(
      publication.delegation.hash,
    );
  });

  it("reports a refusal with its reason, and an outage as unavailable", async () => {
    expect(
      await askPublisher(
        publication,
        reply(403, {
          error: "Not a signer of the delegator",
          refusal: { kind: "not-a-signer" },
        }),
      ),
    ).toEqual({
      kind: "refused",
      message: "Not a signer of the delegator",
    });
    expect(
      await askPublisher(publication, reply(503, { error: "out of funds" })),
    ).toEqual({ kind: "unavailable" });
    expect(
      await askPublisher(
        publication,
        vi.fn(async () => Promise.reject(new Error("offline"))),
      ),
    ).toEqual({ kind: "unavailable" });
    expect(
      await askPublisher(publication, reply(200, { nonsense: true })),
    ).toEqual({ kind: "unavailable" });
  });

  it("asks it to withdraw from revoked claims, and asks nothing without one", () => {
    const fetchFn = reply(200, {});
    askUnpublish([undefined], fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();
    askUnpublish([TRIPLE, undefined], fetchFn);
    expect(
      JSON.parse(
        (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1]
          .body as string,
      ),
    ).toEqual({ tripleIds: [TRIPLE] });
  });
});
