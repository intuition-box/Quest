import { Text } from '@0xintuition/buildproof_ui'

import { Navigate } from '@remix-run/react'

import { useIsAdmin } from '../../lib/hooks/useIsAdmin'

interface AdminRouteProps {
  children: React.ReactNode
}

export function AdminRoute({ children }: AdminRouteProps) {
  const { isAdmin, isLoading } = useIsAdmin()

  if (isLoading) {
    return (
      <div className="p-6">
        <Text>Checking your permissions…</Text>
      </div>
    )
  }

  if (!isAdmin) {
    return <Navigate to="/app" replace />
  }

  return <>{children}</>
}
