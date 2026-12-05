import { redirect, type LoaderFunctionArgs } from '@remix-run/node'

/** /app/hackathon/:id → the Overview tab (default tab of a hackathon). */
export function loader({ params }: LoaderFunctionArgs) {
  return redirect(`/app/hackathon/${params.id}/overview`)
}
