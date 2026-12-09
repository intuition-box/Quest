import type { LoaderFunctionArgs } from 'react-router'
import { Outlet } from 'react-router'
import { getUserWallet } from '@/lib/auth.server'

export async function loader({ request }: LoaderFunctionArgs) {
  // Get the wallet if it exists, but don't require it
  const wallet = await getUserWallet(request)

  return {
    wallet,
  }
}

export default function App() {
  return (
    <div className="h-screen flex">
      <Outlet />
    </div>
  )
}
