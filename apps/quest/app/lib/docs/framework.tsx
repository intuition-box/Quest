import { forwardRef, type ComponentProps, type ReactNode } from 'react'

import { Link as RemixLink, useLocation, useNavigate, useParams, useRevalidator } from '@remix-run/react'
import { FrameworkProvider } from 'fumadocs-core/framework'

/** A Fumadocs link: client navigation inside the app, a plain anchor elsewhere. */
const Link = forwardRef<HTMLAnchorElement, ComponentProps<'a'> & { prefetch?: boolean }>(function Link({ href = '#', prefetch, ...props }, ref) {
  const internal = href.startsWith('/') && !href.startsWith('//')
  if (!internal) return <a ref={ref} href={href} {...props} />
  return <RemixLink ref={ref} to={href} prefetch={prefetch ? 'intent' : 'none'} {...props} />
})

/**
 * Fumadocs is told how this app routes: it ships adapters for Next.js, React
 * Router 7, TanStack and Waku, none for Remix 2, so the four hooks are given
 * here from Remix's own.
 */
export function RemixFramework({ children }: { children: ReactNode }) {
  return (
    <FrameworkProvider
      usePathname={() => useLocation().pathname}
      useParams={() => useParams() as Record<string, string>}
      useRouter={() => {
        const navigate = useNavigate()
        const { revalidate } = useRevalidator()
        return { push: (url) => navigate(url), refresh: revalidate }
      }}
      Link={Link}
    >
      {children}
    </FrameworkProvider>
  )
}
