// Atom / triple creation costs are read on-chain (Intuition V2 getAtomCost /
// getTripleCost) by useMultivault — see @lib/intuition/multivault.

export const PRIZE_OPTIONS = [
  { value: 'First Place', label: 'First Place' },
  { value: 'Second Place', label: 'Second Place' },
  { value: 'Third Place', label: 'Third Place' },
  { value: 'Other', label: 'Other' },
] as { value: string; label: string }[]

export const PRIZE_ORDER = ['Second Place', 'Third Place', 'Other'] as const

export const MAX_RETRY_COUNT = 3
export const RETRY_DELAY = 2000 // 2 secondes

export const DEFAULT_IMAGE = '/buildproof-logo.svg'
