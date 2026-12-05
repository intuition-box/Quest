import type { Hex } from 'viem'

export interface Fund {
  ticker: string
  amount: string
}

export interface Domain {
  domainId: number
  domainName: string
  funds: Fund[]
}

export interface UserDomain {
  domainId: number
  domainName: string
  roles: string
  reputation: string
}

export interface UserData {
  address: string
  domains: UserDomain[]
}

export interface Prize {
  name: string
  amount: number
  percent?: number
  otherName?: string
}

export interface AtomIds {
  [key: string]: Hex
}

export interface Triple {
  subject: string
  predicate: string
  object: string | number
  displayValue?: string
  subjectId?: Hex
  predicateId?: Hex
  objectId?: Hex
}

export interface AtomResult {
  value: string
  id: Hex | null
}

/** bytes32 Intuition V2 term ids */
export interface TripleToCreate {
  subjectId: Hex
  predicateId: Hex
  objectId: Hex
}

export type TripleDisplay = Omit<
  Triple,
  'subjectId' | 'predicateId' | 'objectId'
>
