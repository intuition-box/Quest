import { unlayer } from '@lib/docs/unlayer'
import raw from 'fumadocs-ui/style.css?raw'

/**
 * Fumadocs UI's stylesheet, served as it ships. It is compiled with Tailwind 4,
 * and the app's own CSS pipeline (Tailwind 3) refuses it: read raw, it goes
 * around that pipeline, taken out of its cascade layers (see `unlayer`).
 * Only the documentation's routes link to it.
 */
const styles = unlayer(raw)

export function loader() {
  return new Response(styles, { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } })
}
