import { useEffect, useState } from 'react'

interface Domain {
  domainId: number
  domainName: string
  roles: string
  reputation: string
}

interface UserData {
  address: string
  domains: Domain[]
}

/** User/role API (admins per domain). Configurable; defaults to the historical host. */
export const ADMIN_API_URL: string =
  (import.meta.env?.VITE_ADMIN_API_URL as string | undefined) ||
  'http://217.154.8.211/api/users'

/** Fail fast: the page must not stay in "loading" while the admin API hangs. */
const ADMIN_API_TIMEOUT_MS = 3000

/**
 * Addresses holding the "Administration" role.
 * Returned LOWERCASED (useIsAdmin compares lowercase). Callers that filter
 * V2 GraphQL `creator_id` must checksum them (viem `getAddress`).
 * On failure / timeout: `adminAddresses` is `[]` and `error` is set.
 */
export function useAdminAddresses() {
  const [adminAddresses, setAdminAddresses] = useState<string[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ADMIN_API_TIMEOUT_MS)
    let cancelled = false

    const fetchAdminAddresses = async () => {
      try {
        const response = await fetch(ADMIN_API_URL, {
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error(`Admin API HTTP ${response.status}`)
        }
        const data: UserData[] = await response.json()

        const addresses = (Array.isArray(data) ? data : [])
          .filter((user) =>
            user.domains?.some((domain) =>
              domain.roles?.split(', ').includes('Administration'),
            ),
          )
          .map((user) => user.address.toLowerCase())

        if (!cancelled) setAdminAddresses(addresses)
      } catch (err) {
        if (cancelled) return
        console.warn(
          `[useAdminAddresses] admin API unavailable (${ADMIN_API_URL}):`,
          err instanceof Error ? err.message : err,
        )
        setError(
          err instanceof Error
            ? err
            : new Error('Failed to fetch admin addresses'),
        )
      } finally {
        clearTimeout(timer)
        if (!cancelled) setIsLoading(false)
      }
    }

    fetchAdminAddresses()
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [])

  return { adminAddresses, isLoading, error }
}
