import { useHackathonAtom } from '@lib/hooks/useHackathons'

interface SimpleHackathonInfoProps {
  /** hackathon atom bytes32 term_id */
  hackathonId: string
  isExpanded?: boolean
  onToggle?: () => void
}

export const SimpleHackathonInfo = ({
  hackathonId,
}: SimpleHackathonInfoProps) => {
  const { atom, ipfs, isLoading, isLoadingIpfs, error, notFound } =
    useHackathonAtom(hackathonId)

  if (error) {
    console.error('Error loading hackathon:', error)
    return <div>Error loading hackathon data</div>
  }

  const name = atom?.label || ipfs?.name

  return (
    <div className="bg-gray-800 p-6 rounded-lg text-white">
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-semibold">
            {isLoading
              ? 'Loading...'
              : notFound
                ? 'Hackathon not found'
                : name || 'No name available'}
          </h2>
        </div>
        <div className="text-gray-300">
          {isLoading
            ? 'Loading...'
            : ipfs?.description ||
              (isLoadingIpfs
                ? 'Fetching description...'
                : 'No description available')}
        </div>
      </div>
    </div>
  )
}
