import {
  RELATIONS,
  type AtlasSignals,
} from "@intuition-box/core/delegation/atlas-signals";

/** Atlas says something of this account: a relation, a skill or a tool. */
export const isAttested = (
  atlas: AtlasSignals | undefined,
): atlas is AtlasSignals =>
  (!!atlas && RELATIONS.some((r) => atlas[r].accounts.length > 0)) ||
  (!!atlas && atlas.skills.length + atlas.tools.length > 0);
