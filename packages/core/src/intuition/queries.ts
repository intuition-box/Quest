import { getAddress } from "viem";

/**
 * Intuition V2 GraphQL documents used by this app, with hand-written result types.
 *
 * V1 → V2 cheatsheet:
 *  - `id` / `vault_id` (numeric)  → `term_id` (bytes32 hex string)
 *  - `counter_vault_id`           → `counter_term_id`
 *  - `vault { … }`                → `term { vaults(where: {curve_id: {_eq: $curveId}}) { … } }`
 *  - `counter_vault { … }`        → `counter_term { vaults(…) { … } }`
 *  - user positions               → `positions(where: {account_id: {_eq: $address}})` / `counter_positions(…)`
 *  - account ids are CHECKSUMMED addresses: pass `getAddress(addr)`, never lowercase.
 *  - numeric amounts (shares, assets, share price) are wei strings (18 decimals).
 *
 * Every document here is validated against the live V2 schema (see plan-intuition-v2-migration.md).
 */

// ---------------------------------------------------------------- fragments

const ATOM_FIELDS = /* GraphQL */ `
  term_id
  label
  image
  data
  type
  created_at
  creator_id
`;

const VAULT_FIELDS = /* GraphQL */ `
  curve_id
  total_shares
  total_assets
  current_share_price
  position_count
  market_cap
`;

/**
 * Quest admins' FOR positions on a quest's own triples: a timestamp schedule
 * counts while an admin holds shares on it (ADR 0002). `$admins` defaults to none.
 */
const ADMIN_POSITIONS = /* GraphQL */ `
  positions(
    where: { account_id: { _in: $admins }, curve_id: { _eq: $curveId } }
  ) {
    account_id
    shares
    curve_id
  }
`;

// ---------------------------------------------------------------- types

export type AtomLite = {
  term_id: string;
  label: string | null;
  image: string | null;
  data: string | null;
  type: string;
  created_at: string;
  creator_id: string;
};

export type VaultState = {
  curve_id: string;
  total_shares: string;
  total_assets: string;
  current_share_price: string;
  position_count: number;
  market_cap: string;
};

export type PositionLite = {
  account_id: string;
  shares: string;
  curve_id: string;
};

export type SubjectTriple = {
  term_id: string;
  creator_id: string;
  predicate: AtomLite | null;
  object: AtomLite | null;
  /** the listed admins' FOR positions, default curve (`$admins`) */
  positions?: PositionLite[];
};

export type AtomWithTriples = AtomLite & {
  term: { vaults: VaultState[] } | null;
  as_subject_triples: SubjectTriple[];
};

export type TripleDetailed = {
  term_id: string;
  counter_term_id: string;
  created_at: string;
  creator_id: string;
  subject: AtomWithTriples | null;
  predicate: AtomLite | null;
  object: AtomLite | null;
};

/** schema.org Thing fields the indexer resolves from an atom's IPFS data */
export type AtomThing = {
  value?: {
    thing?: { description?: string | null; url?: string | null } | null;
  } | null;
};

export type TripleWithPositions = {
  term_id: string;
  counter_term_id: string;
  created_at: string;
  creator_id: string;
  subject: (AtomLite & AtomThing) | null;
  predicate: AtomLite | null;
  object: AtomLite | null;
  /** vaults of the FOR side, filtered to the requested curve */
  term: { vaults: VaultState[] } | null;
  /** vaults of the AGAINST side, filtered to the requested curve */
  counter_term: { vaults: VaultState[] } | null;
  /** connected user's FOR positions (empty when no address) */
  positions: PositionLite[];
  /** connected user's AGAINST positions (empty when no address) */
  counter_positions: PositionLite[];
};

// ---------------------------------------------------------------- queries

/**
 * Triples matching `$where`, each with its subject's own outgoing triples
 * (used to read quest metadata: starts_on, ends_on, prizes…).
 */
export const GET_TRIPLES_DETAILED = /* GraphQL */ `
  query GetTriplesDetailed(
    $where: triples_bool_exp!
    $limit: Int
    $offset: Int
    $orderBy: [triples_order_by!]
    $curveId: numeric!
    $admins: [String!] = []
  ) {
    total: triples_aggregate(where: $where) {
      aggregate {
        count
      }
    }
    triples(where: $where, limit: $limit, offset: $offset, order_by: $orderBy) {
      term_id
      counter_term_id
      created_at
      creator_id
      subject {
        ${ATOM_FIELDS}
        term {
          vaults(where: { curve_id: { _eq: $curveId } }) {
            ${VAULT_FIELDS}
          }
        }
        as_subject_triples {
          term_id
          creator_id
          predicate {
            ${ATOM_FIELDS}
          }
          object {
            ${ATOM_FIELDS}
          }
          ${ADMIN_POSITIONS}
        }
      }
      predicate {
        ${ATOM_FIELDS}
      }
      object {
        ${ATOM_FIELDS}
      }
    }
  }
`;
export type GetTriplesDetailedData = {
  total: { aggregate: { count: number } };
  triples: TripleDetailed[];
};
export type GetTriplesDetailedVars = {
  where: Record<string, unknown>;
  limit?: number;
  offset?: number;
  orderBy?: Array<Record<string, unknown>>;
  curveId: string;
  /** checksummed admin addresses whose schedule positions to load */
  admins?: string[];
};

/** Triples with FOR / AGAINST vault state and the user's positions on both sides. */
export const GET_TRIPLES_WITH_POSITIONS = /* GraphQL */ `
  query GetTriplesWithPositions(
    $where: triples_bool_exp
    $limit: Int
    $offset: Int
    $orderBy: [triples_order_by!]
    $address: String
    $curveId: numeric!
  ) {
    total: triples_aggregate(where: $where) {
      aggregate {
        count
      }
    }
    triples(where: $where, limit: $limit, offset: $offset, order_by: $orderBy) {
      term_id
      counter_term_id
      created_at
      creator_id
      subject {
        ${ATOM_FIELDS}
        value {
          thing {
            description
            url
          }
        }
      }
      predicate {
        ${ATOM_FIELDS}
      }
      object {
        ${ATOM_FIELDS}
      }
      term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          ${VAULT_FIELDS}
        }
      }
      counter_term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          ${VAULT_FIELDS}
        }
      }
      positions(
        where: { account_id: { _eq: $address }, curve_id: { _eq: $curveId } }
      ) {
        account_id
        shares
        curve_id
      }
      counter_positions(
        where: { account_id: { _eq: $address }, curve_id: { _eq: $curveId } }
      ) {
        account_id
        shares
        curve_id
      }
    }
  }
`;
export type GetTriplesWithPositionsData = {
  total: { aggregate: { count: number } };
  triples: TripleWithPositions[];
};
export type GetTriplesWithPositionsVars = {
  where?: Record<string, unknown>;
  limit?: number;
  offset?: number;
  orderBy?: Array<Record<string, unknown>>;
  /** checksummed address, from `positionsAddress(addr)`; Hasura rejects null here */
  address: string;
  curveId: string;
};

/** One atom by term_id, with its vault state and outgoing triples. */
export const GET_ATOM = /* GraphQL */ `
  query GetAtom($termId: String!, $curveId: numeric!, $admins: [String!] = []) {
    atom(term_id: $termId) {
      ${ATOM_FIELDS}
      creator {
        id
        label
        image
      }
      term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          ${VAULT_FIELDS}
        }
      }
      as_subject_triples {
        term_id
        creator_id
        predicate {
          ${ATOM_FIELDS}
        }
        object {
          ${ATOM_FIELDS}
        }
        ${ADMIN_POSITIONS}
      }
    }
  }
`;
export type AtomFull = AtomWithTriples & {
  creator: { id: string; label: string; image: string | null } | null;
};
export type GetAtomData = { atom: AtomFull | null };
export type GetAtomVars = {
  termId: string;
  curveId: string;
  /** checksummed admin addresses whose schedule positions to load */
  admins?: string[];
};

/** Live version of GET_ATOM (websocket). */
export const SUB_ATOM = GET_ATOM.replace(
  "query GetAtom(",
  "subscription SubAtom(",
);

/** Atoms by exact label, most-used as predicate first (predicate / tag resolution). */
export const GET_ATOMS_BY_LABEL = /* GraphQL */ `
  query GetAtomsByLabel($label: String!, $limit: Int = 10) {
    atoms(
      where: { label: { _eq: $label } }
      order_by: [
        { as_predicate_triples_aggregate: { count: desc } }
        { as_object_triples_aggregate: { count: desc } }
      ]
      limit: $limit
    ) {
      ${ATOM_FIELDS}
    }
  }
`;
export type GetAtomsByLabelData = { atoms: AtomLite[] };
export type GetAtomsByLabelVars = { label: string; limit?: number };

/** Atoms matching `$where` (search / lists). */
export const GET_ATOMS = /* GraphQL */ `
  query GetAtoms(
    $where: atoms_bool_exp
    $limit: Int
    $offset: Int
    $orderBy: [atoms_order_by!]
    $curveId: numeric!
  ) {
    total: atoms_aggregate(where: $where) {
      aggregate {
        count
      }
    }
    atoms(where: $where, limit: $limit, offset: $offset, order_by: $orderBy) {
      ${ATOM_FIELDS}
      term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          ${VAULT_FIELDS}
        }
      }
    }
  }
`;
export type GetAtomsData = {
  total: { aggregate: { count: number } };
  atoms: Array<AtomLite & { term: { vaults: VaultState[] } | null }>;
};
export type GetAtomsVars = {
  where?: Record<string, unknown>;
  limit?: number;
  offset?: number;
  orderBy?: Array<Record<string, unknown>>;
  curveId: string;
};

// ---------------------------------------------------------------- helpers

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Address variable for position filters: checksummed (V2 account ids are
 * checksummed), or the zero address when disconnected (Hasura rejects null,
 * and the zero address never holds positions → empty arrays).
 */
export const positionsAddress = (address?: string | null) =>
  address ? getAddress(address) : ZERO_ADDRESS;

/** First vault of a term (the query already filters by curve). */
export const vaultOf = (term: { vaults: VaultState[] } | null | undefined) =>
  term?.vaults?.[0] ?? null;

/** Sum of a user's shares across returned positions (wei string → bigint). */
export const sharesOf = (positions: PositionLite[] | null | undefined) =>
  (positions ?? []).reduce((acc, p) => acc + BigInt(p.shares), 0n);

/** All documents, for schema validation scripts. */
/** Number of triples with a given predicate pointing at an object (e.g. a quest's submissions). */
export const COUNT_TRIPLES_TO_OBJECT = /* GraphQL */ `
  query CountTriplesToObject($objectId: String!, $predicateLabel: String!) {
    triples_aggregate(
      where: {
        object_id: { _eq: $objectId }
        predicate: { label: { _eq: $predicateLabel } }
      }
    ) {
      aggregate {
        count
      }
    }
  }
`;
export type CountTriplesToObjectData = {
  triples_aggregate: { aggregate: { count: number } | null };
};
export type CountTriplesToObjectVars = {
  objectId: string;
  predicateLabel: string;
};

// ------------------------------------------------------------ activity (live)

const ACCOUNT_LITE = /* GraphQL */ `
  id
  label
  image
`;

/**
 * Votes and withdrawals: one `signals` row per deposit / redemption.
 * `term.type` is "Triple" (FOR) or "CounterTriple" (AGAINST) and `term.triple`
 * resolves to the claim for both sides. `delta` is unsigned. Whether it is a
 * deposit or a withdrawal comes from `deposit_id` / `redemption_id`.
 * Pass the filter on the claim as `where: { term: { triple: … } }`.
 */
export const SUB_ACTIVITY_SIGNALS = /* GraphQL */ `
  subscription ActivitySignals($where: signals_bool_exp!, $limit: Int!) {
    signals(
      where: $where
      order_by: [{ created_at: desc }, { id: desc }]
      limit: $limit
    ) {
      id
      created_at
      transaction_hash
      delta
      deposit_id
      redemption_id
      account {
        ${ACCOUNT_LITE}
      }
      deposit {
        sender_id
        receiver_id
        receiver {
          ${ACCOUNT_LITE}
        }
      }
      term {
        type
        triple {
          term_id
          subject {
            term_id
            label
            image
          }
          object {
            term_id
            label
          }
        }
      }
    }
  }
`;
export type ActivitySignal = {
  id: string;
  created_at: string;
  transaction_hash: string;
  delta: string;
  deposit_id: string | null;
  redemption_id: string | null;
  account: { id: string; label: string; image: string | null } | null;
  /** a delegated deposit has sender (the voting account) != receiver (the owner's wallet), ADR 0020 */
  deposit: {
    sender_id: string;
    receiver_id: string;
    receiver: { id: string; label: string; image: string | null } | null;
  } | null;
  term: {
    type: string;
    triple: {
      term_id: string;
      subject: { term_id: string; label: string; image: string | null } | null;
      object: { term_id: string; label: string } | null;
    } | null;
  } | null;
};
export type ActivitySignalsData = { signals: ActivitySignal[] };

/** New claims (e.g. submissions): triples matching `where`, newest first. */
export const SUB_ACTIVITY_TRIPLES = /* GraphQL */ `
  subscription ActivityTriples($where: triples_bool_exp!, $limit: Int!) {
    triples(where: $where, order_by: [{ created_at: desc }], limit: $limit) {
      term_id
      created_at
      transaction_hash
      creator {
        ${ACCOUNT_LITE}
      }
      subject {
        term_id
        label
        image
      }
      object {
        term_id
        label
      }
    }
  }
`;
export type ActivityTriple = {
  term_id: string;
  created_at: string;
  transaction_hash: string;
  creator: { id: string; label: string; image: string | null } | null;
  subject: { term_id: string; label: string; image: string | null } | null;
  object: { term_id: string; label: string } | null;
};
export type ActivityTriplesData = { triples: ActivityTriple[] };
export type ActivityVars = { where: Record<string, unknown>; limit: number };

export const ALL_DOCUMENTS = {
  SUB_ACTIVITY_SIGNALS,
  SUB_ACTIVITY_TRIPLES,
  COUNT_TRIPLES_TO_OBJECT,
  GET_TRIPLES_DETAILED,
  GET_TRIPLES_WITH_POSITIONS,
  GET_ATOM,
  SUB_ATOM,
  GET_ATOMS_BY_LABEL,
  GET_ATOMS,
};
