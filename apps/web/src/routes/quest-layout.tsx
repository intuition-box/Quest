import { QuestNavbar } from '@/quests/quest-navbar'
import { Outlet } from 'react-router'
import { getUser } from '@/lib/auth.server'
import { ErrorPage } from '@/components/error-page'

import type { Route } from './+types/quest-layout'

export async function loader({ request, params }: Route.LoaderArgs) {
  // Read-only pages: open to everyone. The wallet (if connected) is only
  // used to show the visitor's own positions.
  const user = await getUser(request)
  return {
    userAddress: user?.wallet?.address ?? null,
    // bytes32 term_id of the quest atom (V2) — never parse it as a number
    atomId: params.id,
  }
}

export default function QuestPage({ loaderData }: Route.ComponentProps) {
  return (
    <div className="flex w-full flex-col">
      <div className="mb-4 mt-2 w-full">
        <QuestNavbar />
      </div>
      <div className="w-full">
        <Outlet context={loaderData} />
      </div>
    </div>
  )
}

export function ErrorBoundary() {
  return <ErrorPage routeName="quest/$id" />
}
