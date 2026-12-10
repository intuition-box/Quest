/** Server-side view of the connected wallet (see `auth.server.ts`). */
export type SessionUser = {
  id: string;
  wallet: { address: string };
};
