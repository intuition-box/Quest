import { META } from "@intuition-box/core/quests/constants";

import { adminMetaValue } from "./ontology";

/** "4000 USDC" → { amount: 4000, unit: "USDC" } */
export const parseAmount = (label?: string) => {
  if (!label) return null;
  const m = label.replace(/,/g, "").match(/^\s*([\d.]+)\s*(.*)$/);
  if (!m) return null;
  const amount = Number(m[1]);
  return Number.isFinite(amount) ? { amount, unit: m[2].trim() } : null;
};

/** The quest's total reward, from the admin's `total cash prize` claim; null when none is set. */
export const questReward = (meta: Parameters<typeof adminMetaValue>[0]) =>
  parseAmount(adminMetaValue(meta, META.reward));
