import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { getAddress, isAddress } from "viem";

import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { QUEST_SCOPE } from "@/quests/scope";

type Account = { id: string; label: string | null };
export type AccountStatus = "member" | "nominated" | undefined;

/** The indexer labels unnamed accounts "0x868f...Daf0": that is not a name. */
export const accountName = (label: string | null | undefined) =>
  label && !isAddress(label) && !/^0x[0-9a-f]+\.{2,}/i.test(label)
    ? label
    : null;

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Deterministic two-colour gradient from an address. */
export const addressGradient = (a: string) => {
  const h = parseInt(a.slice(2, 8), 16) % 360;
  return `linear-gradient(135deg, hsl(${h} 70% 60%), hsl(${(h + 60) % 360} 70% 40%))`;
};

// People active in quests: authors of entries / proposals and their voters.
const ACTIVE = /* GraphQL */ `
  query QuestPeople($where: triples_bool_exp!) {
    triples(where: $where, limit: 200) {
      creator {
        id
        label
      }
      positions(limit: 50) {
        account {
          id
          label
        }
      }
      counter_positions(limit: 50) {
        account {
          id
          label
        }
      }
    }
  }
`;
type ActiveData = {
  triples: Array<{
    creator: Account | null;
    positions: Array<{ account: Account | null }>;
    counter_positions: Array<{ account: Account | null }>;
  }>;
};

// Any Intuition account, by name or address (no ordering: fast on mainnet).
const SEARCH = /* GraphQL */ `
  query SearchAccounts($q: String!) {
    accounts(
      where: {
        type: { _eq: "Default" }
        _or: [{ label: { _ilike: $q } }, { id: { _ilike: $q } }]
      }
      limit: 12
    ) {
      id
      label
    }
  }
`;

/** Options whose extra line is asked for: one screen of the list and a little more. */
const SHOWN_LIMIT = 24;

const useDebounced = <T,>(value: T, ms: number) => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

/**
 * Wallet field with suggestions: click for people active in quests, type to
 * search every Intuition account by name or address, or paste an address.
 */
export function AccountPicker({
  id,
  value,
  onChange,
  statusOf,
  invalid,
  membersFirst = false,
  metaOf,
  onShown,
}: {
  id: string;
  /** selected address (checksummed) or the raw text typed */
  value: string;
  onChange: (value: string) => void;
  statusOf: (address: string) => AccountStatus;
  invalid?: boolean;
  /** suggest approved members first, as the delegate picker does (ADR 0013) */
  membersFirst?: boolean;
  /** One more line under an option, such as the signals on a delegate. */
  metaOf?: (address: string) => ReactNode;
  /** The first options listed while the list is open: what `metaOf` will be asked about. */
  onShown?: (addresses: string[]) => void;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [picked, setPicked] = useState<Account | null>(null);

  const query = value.trim();
  const debounced = useDebounced(query, 250);
  const searching = debounced.length >= 2 && !(picked && picked.id === value);

  const active = useIntuitionQuery<ActiveData>(
    ["quest-people"],
    ACTIVE,
    { where: QUEST_SCOPE },
    { staleTime: 60_000 },
  );
  const search = useIntuitionQuery<{ accounts: Account[] }>(
    ["account-search", debounced],
    SEARCH,
    { q: `%${debounced}%` },
    { enabled: searching, staleTime: 60_000 },
  );

  const suggestions = useMemo(() => {
    const seen = new Map<string, Account>();
    for (const t of active.data?.triples ?? []) {
      for (const a of [
        t.creator,
        ...t.positions.map((p) => p.account),
        ...t.counter_positions.map((p) => p.account),
      ]) {
        if (a?.id && isAddress(a.id) && !seen.has(getAddress(a.id)))
          seen.set(getAddress(a.id), { ...a, id: getAddress(a.id) });
      }
    }
    // not yet nominated first (members first for a delegate), then named accounts
    const rank = (a: Account) =>
      membersFirst
        ? Number(statusOf(a.id) !== "member")
        : Number(!!statusOf(a.id));
    return [...seen.values()].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(!accountName(a.label)) - Number(!accountName(b.label)),
    );
  }, [active.data, statusOf, membersFirst]);

  const options: Account[] = useMemo(() => {
    if (!searching) return suggestions;
    const found = (search.data?.accounts ?? [])
      .filter((a) => isAddress(a.id))
      .map((a) => ({ ...a, id: getAddress(a.id) }));
    // a pasted address that the indexer doesn't know is still valid
    if (isAddress(query) && !found.some((a) => a.id === getAddress(query))) {
      found.unshift({ id: getAddress(query), label: null });
    }
    return found;
  }, [searching, suggestions, search.data, query]);

  useEffect(() => setHighlight(0), [debounced, open]);

  // told once per distinct list: the parent reads the signals of what is on screen
  const shownKey = open
    ? options
        .slice(0, SHOWN_LIMIT)
        .map((a) => a.id)
        .join(",")
    : "";
  useEffect(() => {
    if (shownKey) onShown?.(shownKey.split(","));
    // `onShown` is the parent's setter: only a new list matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey]);

  const pick = (a: Account) => {
    setPicked(a);
    onChange(a.id);
    setOpen(false);
    inputRef.current?.blur();
  };

  const loading = searching
    ? search.isFetching && !search.data
    : active.isLoading;
  const selectedName =
    picked && picked.id === value ? accountName(picked.label) : null;

  return (
    <div className="relative">
      <div
        className={`flex items-center gap-3 rounded-xl border bg-black/30 px-3 py-2 transition-colors ${
          open
            ? "border-ib-brand/60 ring-2 ring-ib-brand/20"
            : invalid
              ? "border-ib-red/60"
              : "border-white/10 hover:border-white/25"
        }`}
        onClick={() => inputRef.current?.focus()}
      >
        {isAddress(value) ? (
          <span
            aria-hidden
            className="h-7 w-7 shrink-0 rounded-full"
            style={{ background: addressGradient(value) }}
          />
        ) : (
          <svg
            aria-hidden
            viewBox="0 0 20 20"
            className="h-5 w-5 shrink-0 text-white/40"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="9" cy="9" r="5.5" />
            <path d="M13.5 13.5 17 17" />
          </svg>
        )}
        <div className="min-w-0 flex-1">
          {selectedName && !open && (
            <div className="truncate text-sm font-medium text-white">
              {selectedName}
            </div>
          )}
          <input
            ref={inputRef}
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search a name or paste an address (0x…)"
            value={value}
            onChange={(e) => {
              setPicked(null);
              onChange(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
                setHighlight((h) => Math.min(h + 1, options.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHighlight((h) => Math.max(h - 1, 0));
              } else if (e.key === "Enter" && open && options[highlight]) {
                e.preventDefault();
                pick(options[highlight]);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            aria-invalid={invalid}
            className={`w-full min-w-0 border-none bg-transparent p-0 font-mono text-white placeholder:font-sans placeholder:text-white/35 focus:ring-0 focus:outline-hidden ${
              selectedName && !open ? "text-xs text-white/55" : "text-sm"
            }`}
          />
        </div>
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full right-0 left-0 z-40 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-white/10 bg-[#141416] p-1 shadow-2xl shadow-black/60"
        >
          {!searching && (
            <li className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wider text-white/40 uppercase">
              Active in quests
            </li>
          )}
          {loading ? (
            <li className="px-3 py-2 text-sm text-white/50">
              {searching ? "Searching…" : "Loading…"}
            </li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-sm text-white/50">
              {searching
                ? `No account matches “${query}”. Paste their full address.`
                : "Type a name or an address."}
            </li>
          ) : (
            options.map((a, i) => {
              const name = accountName(a.label);
              const status = statusOf(a.id);
              return (
                <li
                  key={a.id}
                  role="option"
                  aria-selected={a.id === value}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => pick(a)}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 ${i === highlight ? "bg-white/[0.07]" : ""}`}
                >
                  <span
                    aria-hidden
                    className="h-7 w-7 shrink-0 rounded-full"
                    style={{ background: addressGradient(a.id) }}
                  />
                  <span className="min-w-0 flex-1">
                    {name ? (
                      <>
                        <span className="block truncate text-sm font-medium text-white">
                          {name}
                        </span>
                        <span className="block font-mono text-xs text-white/45">
                          {shortAddress(a.id)}
                        </span>
                        {metaOf?.(a.id)}
                      </>
                    ) : (
                      <>
                        <span className="block truncate font-mono text-sm text-white">
                          {shortAddress(a.id)}
                        </span>
                        <span className="block text-xs text-white/35">
                          No name
                        </span>
                        {metaOf?.(a.id)}
                      </>
                    )}
                  </span>
                  {status === "member" ? (
                    <span className="shrink-0 rounded-full border border-ib-brand/30 bg-ib-brand/10 px-2 py-0.5 text-[11px] text-ib-brand">
                      Member
                    </span>
                  ) : status === "nominated" ? (
                    <span className="shrink-0 rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-white/60">
                      Nominated
                    </span>
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
