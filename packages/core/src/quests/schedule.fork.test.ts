// @vitest-environment node
/**
 * Fork test: a schedule written with timestamp atoms is held by the admin, and a
 * reschedule leaves only the new one held (ADRs 0002, 0009-0011), on an anvil
 * fork of Intuition testnet 13579.
 *
 *   anvil --fork-url https://testnet.rpc.intuition.systems/http --port 8547
 *   FORK_RPC_URL=http://127.0.0.1:8547 bunx vitest run schedule.fork
 *
 * Skipped without FORK_RPC_URL. Writes only to the fork.
 */
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  http,
  parseEther,
  stringToHex,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { INTUITION_NETWORKS, intuitionTestnet } from "../intuition/network";
import { planDateSchedule, type DateSchedulePlan } from "./schedule";

const RPC = process.env.FORK_RPC_URL;
const MV = INTUITION_NETWORKS.testnet.multivault;
/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;
/** `starts_on` / `ends_on` on testnet, read by label through the app's GetAtomsByLabel, 2026-12-06. */
const STARTS_ON: Hex =
  "0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c";
const ENDS_ON: Hex =
  "0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6";

const utcDay = (offset: number) => {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + offset,
    ),
  )
    .toISOString()
    .slice(0, 10);
};

describe.skipIf(!RPC)(
  "quest schedule on a 13579 fork",
  { timeout: 600_000 },
  () => {
    const admin = privateKeyToAccount(generatePrivateKey());
    let client: PublicClient;
    let wallet: ReturnType<
      typeof createWalletClient<
        ReturnType<typeof http>,
        typeof intuitionTestnet,
        typeof admin
      >
    >;
    let questId: Hex;
    let curveId: bigint;
    let first: DateSchedulePlan;

    const mv = { address: MV, abi: multivaultV2Abi } as const;
    const write = async (data: Hex, value: bigint) => {
      const hash = await wallet.sendTransaction({
        to: MV,
        data,
        value,
        gas: GAS,
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      expect(receipt.status).toBe("success");
    };
    const sharesOf = (termId: Hex) =>
      client.readContract({
        ...mv,
        functionName: "getShares",
        args: [admin.address, termId, curveId],
      });

    /** What `scheduleQuest` sends, in its order: atoms, triples, deposits, redemption. */
    async function execute(plan: DateSchedulePlan) {
      if (plan.atoms.length) {
        const cost = await client.readContract({
          ...mv,
          functionName: "getAtomCost",
        });
        await write(
          encodeFunctionData({
            abi: multivaultV2Abi,
            functionName: "createAtoms",
            args: [
              plan.atoms.map((t) => stringToHex(t)),
              plan.atoms.map(() => cost),
            ],
          }),
          cost * BigInt(plan.atoms.length),
        );
      }
      if (plan.create.length) {
        const cost = await client.readContract({
          ...mv,
          functionName: "getTripleCost",
        });
        await write(
          encodeFunctionData({
            abi: multivaultV2Abi,
            functionName: "createTriples",
            args: [
              plan.create.map((t) => t.subjectId),
              plan.create.map((t) => t.predicateId),
              plan.create.map((t) => t.objectId),
              plan.create.map(() => cost),
            ],
          }),
          cost * BigInt(plan.create.length),
        );
      }
      if (plan.stakes.length) {
        await write(
          encodeFunctionData({
            abi: multivaultV2Abi,
            functionName: "depositBatch",
            args: [
              admin.address,
              plan.stakes,
              plan.stakes.map(() => curveId),
              plan.stakes.map(() => plan.stake),
              plan.stakes.map(() => 1n),
            ],
          }),
          plan.stake * BigInt(plan.stakes.length),
        );
      }
      if (plan.redeem.length) {
        const shares = await Promise.all(
          plan.redeem.map((t) =>
            client.readContract({
              ...mv,
              functionName: "maxRedeem",
              args: [admin.address, t, curveId],
            }),
          ),
        );
        await write(
          encodeFunctionData({
            abi: multivaultV2Abi,
            functionName: "redeemBatch",
            args: [
              admin.address,
              plan.redeem,
              plan.redeem.map(() => curveId),
              shares,
              plan.redeem.map(() => 0n),
            ],
          }),
          0n,
        );
      }
    }

    beforeAll(async () => {
      // viem's chain-specific client type; the test only sends plain reads and receipts
      client = createPublicClient({
        chain: intuitionTestnet,
        transport: http(RPC),
      }) as PublicClient;
      wallet = createWalletClient({
        account: admin,
        chain: intuitionTestnet,
        transport: http(RPC),
      });
      await createTestClient({
        mode: "anvil",
        transport: http(RPC),
      }).setBalance({ address: admin.address, value: parseEther("100") });
      curveId = (
        await client.readContract({
          ...mv,
          functionName: "getBondingCurveConfig",
        })
      ).defaultCurveId;
      // a fresh quest atom, so every schedule atom and triple of the test is ours
      const quest = `fork-quest-${admin.address}`;
      questId = await client.readContract({
        ...mv,
        functionName: "calculateAtomId",
        args: [stringToHex(quest)],
      });
      const cost = await client.readContract({
        ...mv,
        functionName: "getAtomCost",
      });
      await write(
        encodeFunctionData({
          abi: multivaultV2Abi,
          functionName: "createAtoms",
          args: [[stringToHex(quest)], [cost]],
        }),
        cost,
      );
    }, 600_000);

    const request = (
      startDay: string,
      endDay: string,
      previous: Hex[] = [],
    ) => ({
      multivault: MV,
      questId,
      admin: admin.address,
      startsOnId: STARTS_ON,
      endsOnId: ENDS_ON,
      startDay,
      endDay,
      previous,
    });

    it("a schedule in the delegation window ends with the admin holding shares on both triples", async () => {
      first = await planDateSchedule(client, request(utcDay(-3), utcDay(2)));
      expect(first.stakes).toEqual([first.startTripleId, first.endTripleId]);
      await execute(first);
      expect(await sharesOf(first.startTripleId)).toBeGreaterThan(0n);
      expect(await sharesOf(first.endTripleId)).toBeGreaterThan(0n);
      // the timestamp atoms carry the plain text, readable on chain
      const [, , startAtom] = await client.readContract({
        ...mv,
        functionName: "triple",
        args: [first.startTripleId],
      });
      const data = await client.readContract({
        ...mv,
        functionName: "atom",
        args: [startAtom],
      });
      expect(data).toBe(
        stringToHex(String(Date.parse(`${utcDay(-3)}T00:00:00Z`) / 1000)),
      );
    });

    it("scheduling the same days again changes nothing", async () => {
      const again = await planDateSchedule(
        client,
        request(utcDay(-3), utcDay(2), [
          first.startTripleId,
          first.endTripleId,
        ]),
      );
      expect(again).toMatchObject({
        atoms: [],
        create: [],
        stakes: [],
        redeem: [],
      });
    });

    it("a reschedule leaves only the new schedule held", async () => {
      const next = await planDateSchedule(
        client,
        request(utcDay(5), utcDay(11), [
          first.startTripleId,
          first.endTripleId,
        ]),
      );
      expect(next.redeem).toEqual(
        [first.startTripleId, first.endTripleId].map((t) => t.toLowerCase()),
      );
      await execute(next);
      expect(await sharesOf(first.startTripleId)).toBe(0n);
      expect(await sharesOf(first.endTripleId)).toBe(0n);
      expect(await sharesOf(next.startTripleId)).toBeGreaterThan(0n);
      expect(await sharesOf(next.endTripleId)).toBeGreaterThan(0n);
    });
  },
);
