import { redirect } from '@remix-run/node'
import { PATHS } from '@/lib/paths'

export async function loader() {
  return redirect(PATHS.QUEST)
}
