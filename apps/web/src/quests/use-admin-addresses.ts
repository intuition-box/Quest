import { QUEST_ADMINS } from "@/lib/constants";

/**
 * Quest admins: the addresses in VITE_QUEST_ADMINS, lowercased.
 * Callers that filter V2 GraphQL `creator_id` must checksum them (viem `getAddress`).
 */
export function useAdminAddresses() {
  return { adminAddresses: QUEST_ADMINS, isLoading: false, error: null };
}
