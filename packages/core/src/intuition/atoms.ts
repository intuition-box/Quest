import type { Hex } from "viem";

import { gqlRequest } from "./graphql";
import {
  GET_ATOMS_BY_LABEL,
  type AtomLite,
  type GetAtomsByLabelData,
  type GetAtomsByLabelVars,
} from "./queries";

/**
 * Canonical atom for a label (predicates like "has tag", tags like "Intuition.box Quest").
 *
 * Intuition skill rule: never hard-code predicate ids. Among atoms with the exact
 * label, prefer any non-TextObject (structured / IPFS-pinned) atom, most used first;
 * a TextObject is a legacy plain-string duplicate and is only a last resort.
 * Returns null when no atom has that label yet (caller pins + creates it).
 */
export async function findCanonicalAtomByLabel(
  label: string,
): Promise<AtomLite | null> {
  const { atoms } = await gqlRequest<GetAtomsByLabelData, GetAtomsByLabelVars>(
    GET_ATOMS_BY_LABEL,
    { label, limit: 10 },
  );
  return atoms.find((a) => a.type !== "TextObject") ?? null;
}

export const asHex = (id: string) => id as Hex;
