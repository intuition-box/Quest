import { useAccount } from 'wagmi'

import { useAdminAddresses } from './useAdminAddresses'

export function useIsAdmin() {
  const { address } = useAccount()
  const { adminAddresses, isLoading, error } = useAdminAddresses()

  const isAdmin =
    address
      ? adminAddresses.includes(address.toLowerCase())
      : false

  return {
    isAdmin,
    isLoading,
    error,
  }
}
