import { isAddressEqual, type Hex } from "viem";

import {
  capOf,
  type CurrentDelegation,
  type DelegateRow,
} from "./delegate-split";

/**
 * The edited rows of a save that stopped midway (PR #21 review, finding 5),
 * read against the delegations live after it: a row the save had to sign
 * takes the delegation it signed (same delegate, quests and cap, not live
 * before the save), and a row loses its link to a delegation the save already
 * revoked. Planned again, the rows give only the steps left.
 */
export function adoptSigned({
  total,
  rows,
  before,
  current,
}: {
  total: bigint;
  rows: readonly DelegateRow[];
  /** The hashes live when the save started. */
  before: readonly Hex[];
  /** The delegations live now, re-read after the stop. */
  current: readonly CurrentDelegation[];
}): DelegateRow[] {
  const has = (list: readonly Hex[], hash: Hex) =>
    list.some((x) => x.toLowerCase() === hash.toLowerCase());
  const live = current.map((c) => c.hash);
  const claimed: Hex[] = rows.flatMap((r) =>
    r.current && has(live, r.current) ? [r.current] : [],
  );
  return rows.map(({ current: link, ...row }) => {
    if (link && has(live, link)) return { ...row, current: link };
    const cap = capOf(total, row.percent);
    const signed = current.find(
      (c) =>
        !has(before, c.hash) &&
        !has(claimed, c.hash) &&
        isAddressEqual(c.delegate, row.delegate) &&
        c.domainId.toLowerCase() === row.domainId.toLowerCase() &&
        c.cap === cap,
    );
    if (!signed) return row;
    claimed.push(signed.hash);
    return { ...row, current: signed.hash };
  });
}
