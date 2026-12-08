import { MEMBER_ORGS, MEMBER_PREDICATES } from '../../consts/general'

/**
 * Every membership claim: (account, is member of, intuition.box), from anyone.
 * Pure data, so the resolution script reads the same claims as the app.
 */
export const MEMBERSHIP_WHERE = {
  predicate: { label: { _in: MEMBER_PREDICATES } },
  object: { label: { _in: MEMBER_ORGS } },
  subject: { type: { _eq: 'Account' } },
}
