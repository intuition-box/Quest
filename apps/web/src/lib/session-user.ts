/** Server-side view of the connected wallet (see `.server/auth.ts`). */
export type SessionUser = {
  id: string
  wallet: { address: string }
}
