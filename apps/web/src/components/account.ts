import { isAddress } from "viem";

/** Where an account stands with the collection: an approved member, nominated, or neither. */
export type AccountStatus = "member" | "nominated" | undefined;

/** The indexer labels unnamed accounts "0x868f...Daf0": that is not a name. */
export const accountName = (label: string | null | undefined) =>
  label && !isAddress(label) && !/^0x[0-9a-f]+\.{2,}/i.test(label)
    ? label
    : null;

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
