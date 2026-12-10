import {
  RELATIONS,
  type AtlasSignals,
} from "@intuition-box/core/delegation/atlas-signals";

import { useAccountNames } from "@/members/use-account-names";

/**
 * The names of the accounts behind an account's attestations: the name this
 * network gives an attester, as everywhere else on the page; else the name
 * the attestation's own network gives it. Reads nothing without `atlas`.
 */
export function useAttesterNames(
  atlas: AtlasSignals | undefined,
  names: Readonly<Record<string, string>>,
) {
  const everyone = atlas
    ? [
        ...RELATIONS.flatMap((r) => atlas[r].accounts),
        ...[...atlas.skills, ...atlas.tools].flatMap((a) => [
          ...a.for.accounts,
          ...a.against.accounts,
        ]),
      ]
    : [];
  const local = useAccountNames(everyone);
  return (a: string) =>
    local.hasName(a) ? local.nameOf(a) : (names[a] ?? local.nameOf(a));
}
