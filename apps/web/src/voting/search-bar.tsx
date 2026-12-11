import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useQuestClaimLabels, type ClaimParts } from "@/quests/scope";

type Part = keyof ClaimParts;
export type ClaimSearch = { [K in Part]: string | null };

const EMPTY: ClaimSearch = { subject: null, predicate: null, object: null };
const PARTS: { key: Part; label: string; placeholder: string }[] = [
  { key: "subject", label: "Subject", placeholder: "Any entry or quest" },
  { key: "predicate", label: "Predicate", placeholder: "Any relation" },
  { key: "object", label: "Object", placeholder: "Any quest" },
];

interface SearchBarProps {
  onSearch: (search: ClaimSearch) => void;
  initialValues?: ClaimSearch;
}

/**
 * Claim filter: three comboboxes (subject, predicate, object). Options are the
 * labels used in quest claims, narrowed to those compatible with the other
 * two picks. Picking an option applies the filter.
 */
export const SearchBar = ({ onSearch, initialValues }: SearchBarProps) => {
  const [value, setValue] = useState<ClaimSearch>(initialValues ?? EMPTY);
  const { claims, isLoading } = useQuestClaimLabels();

  useEffect(() => {
    if (initialValues) setValue(initialValues);
  }, [initialValues]);

  const set = (part: Part, v: string | null) => {
    const next = { ...value, [part]: v };
    setValue(next);
    onSearch(next);
  };

  // For each part: labels (with claim counts) of claims matching the other parts.
  const options = useMemo(() => {
    const out = {} as Record<Part, { label: string; count: number }[]>;
    for (const { key } of PARTS) {
      const counts = new Map<string, number>();
      for (const c of claims) {
        const fits = PARTS.every(
          (p) => p.key === key || !value[p.key] || c[p.key] === value[p.key],
        );
        if (fits && c[key]) counts.set(c[key], (counts.get(c[key]) ?? 0) + 1);
      }
      out[key] = [...counts]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    }
    return out;
  }, [claims, value]);

  const active = PARTS.some((p) => value[p.key]);

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-stretch sm:gap-0">
        {PARTS.map((p, i) => (
          <div key={p.key} className="contents">
            {i > 0 && (
              <span
                aria-hidden
                className="hidden w-4 self-center border-t border-white/15 sm:block"
              />
            )}
            <Combobox
              label={p.label}
              placeholder={p.placeholder}
              value={value[p.key]}
              options={options[p.key]}
              loading={isLoading}
              onSelect={(v) => set(p.key, v)}
            />
          </div>
        ))}
      </div>
      {active && (
        <button
          type="button"
          onClick={() => {
            setValue(EMPTY);
            onSearch(EMPTY);
          }}
          className="shrink-0 rounded-xl border border-white/10 px-4 py-2 text-sm text-white/70 transition-colors hover:border-white/25 hover:text-white"
        >
          Clear
        </button>
      )}
    </div>
  );
};

function Combobox({
  label,
  placeholder,
  value,
  options,
  loading,
  onSelect,
}: {
  label: string;
  placeholder: string;
  value: string | null;
  options: { label: string; count: number }[];
  loading: boolean;
  onSelect: (value: string | null) => void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? options.filter((o) => o.label.toLowerCase().includes(q))
      : options;
  }, [options, query]);

  useEffect(() => setHighlight(0), [query, open]);

  const pick = (v: string | null) => {
    onSelect(v);
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && filtered[highlight]) pick(filtered[highlight].label);
    } else if (e.key === "Escape") {
      setOpen(false);
      setQuery("");
    } else if (e.key === "Backspace" && !query && value) {
      onSelect(null);
    }
  };

  return (
    <div className="relative min-w-0">
      {/* the whole box is the field: clicking anywhere focuses the input */}
      <label
        htmlFor={id}
        className={`flex h-full min-h-14 cursor-text flex-col justify-center rounded-xl border px-3.5 py-2 transition-colors ${
          open
            ? "border-ib-brand/60 bg-ib-card ring-2 ring-ib-brand/20"
            : value
              ? "border-ib-brand/30 bg-ib-brand/[0.06] hover:border-ib-brand/50"
              : "border-white/10 bg-ib-card hover:border-white/25"
        }`}
      >
        <span className="text-[11px] font-medium tracking-wider text-white/45 uppercase">
          {label}
        </span>
        <span className="flex items-center gap-2">
          <input
            ref={inputRef}
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            autoComplete="off"
            value={open ? query : (value ?? "")}
            placeholder={open && value ? value : placeholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              setQuery("");
            }}
            onKeyDown={onKeyDown}
            className="w-full min-w-0 truncate border-none bg-transparent p-0 text-[15px] text-white placeholder:text-white/35 focus:ring-0 focus:outline-hidden"
          />
          {value && !open ? (
            <button
              type="button"
              aria-label={`Clear ${label.toLowerCase()}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.preventDefault();
                onSelect(null);
              }}
              className="-mr-1 shrink-0 rounded-full p-1 text-white/50 hover:bg-white/10 hover:text-white"
            >
              <svg
                viewBox="0 0 16 16"
                className="h-3.5 w-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          ) : (
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className={`h-3.5 w-3.5 shrink-0 text-white/40 transition-transform ${open ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 6l4 4 4-4" />
            </svg>
          )}
        </span>
      </label>

      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          // keep focus in the input while clicking an option
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full right-0 left-0 z-40 mt-1.5 max-h-72 min-w-56 overflow-y-auto rounded-xl border border-white/10 bg-[#141416] p-1 shadow-2xl shadow-black/60"
        >
          {loading ? (
            <li className="px-3 py-2 text-sm text-white/50">Loading…</li>
          ) : filtered.length === 0 ? (
            <li className="px-3 py-2 text-sm text-white/50">
              {query
                ? `Nothing matches “${query}”`
                : "No options with these filters"}
            </li>
          ) : (
            filtered.map((o, i) => (
              <li
                key={o.label}
                role="option"
                aria-selected={o.label === value}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => pick(o.label)}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm ${
                  i === highlight
                    ? "bg-white/[0.07] text-white"
                    : "text-white/75"
                }`}
              >
                <span className="truncate">{o.label}</span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-white/40">
                  {o.count} {o.count === 1 ? "claim" : "claims"}
                  {o.label === value && (
                    <span className="text-ib-brand">✓</span>
                  )}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
