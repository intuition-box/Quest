import { UserPresenter } from '@0xintuition/api'

/** Server-side view of the connected wallet (see `.server/auth.ts`). */
export type SessionUser = {
  id: string
  wallet: { address: string }
}

export type ExtendedUserPresenter = UserPresenter & {
  user: {
    id: string
    privy_id: string
    image: string
    wallet: string
    display_name: string
    description: string
    ens_name?: string
    total: number
  }
}
