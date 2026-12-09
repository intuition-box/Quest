import { redirect } from 'react-router'
import type { LoaderFunctionArgs } from 'react-router'
import { safeRedirectPath } from '@/lib/redirect'

export async function loader({ request }: LoaderFunctionArgs) {
  const redirectTo = new URL(request.url).searchParams.get('redirectTo')
  throw redirect(safeRedirectPath(redirectTo))
}

export default function Index() {
  return null
}
