import { HackathonNavbar } from '@components/hackathon/hackathonNavbar'
import { json, LoaderFunctionArgs } from '@remix-run/node'
import { Outlet, useLoaderData, useParams } from '@remix-run/react'
import { getUser } from '@server/auth'
import { ErrorPage } from 'app/components/error-page'

export async function loader({ request, params }: LoaderFunctionArgs) {
  // Read-only pages: open to everyone. The wallet (if connected) is only
  // used to show the visitor's own positions.
  const user = await getUser(request)
  return json({
    userAddress: user?.wallet?.address ?? null,
    // bytes32 term_id of the hackathon atom (V2) — never parse it as a number
    atomId: params.id ?? '',
  })
}

export default function HackathonPage() {
  const { id } = useParams()
  const loaderData = useLoaderData<typeof loader>()

  if (!id) {
    return <div>Hackathon not found</div>
  }

  return (
    <div className="flex w-full flex-col">
      <div className="mb-4 mt-2 w-full">
        <HackathonNavbar />
      </div>
      <div className="w-full">
        <Outlet context={loaderData} />
      </div>
    </div>
  )
}

export function ErrorBoundary() {
  return <ErrorPage routeName="hackathon/$id" />
}
