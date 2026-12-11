import type { Relation } from "@intuition-box/core/delegation/atlas-signals";

/** The order of the four counts, as the user set it (2026-12-08). */
export const PROOF_ORDER: readonly Relation[] = [
  "trust",
  "collaborates",
  "follow",
  "interacted",
];
