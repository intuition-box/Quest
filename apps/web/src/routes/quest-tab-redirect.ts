import { redirect, type LoaderFunctionArgs } from 'react-router'

/** /app/quest/:id → the Overview tab (default tab of a quest). */
export function loader({ params }: LoaderFunctionArgs) {
  return redirect(`/app/quest/${params.id}/overview`)
}
