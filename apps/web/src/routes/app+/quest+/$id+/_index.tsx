import { redirect, type LoaderFunctionArgs } from '@remix-run/node'

/** /app/quest/:id → the Overview tab (default tab of a quest). */
export function loader({ params }: LoaderFunctionArgs) {
  return redirect(`/app/quest/${params.id}/overview`)
}
