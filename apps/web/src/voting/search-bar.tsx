import { useId, useMemo, useState } from "react";

import { Button } from "@waveso/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@waveso/ui/combobox";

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

  // new values from the page replace the picks
  const [synced, setSynced] = useState(initialValues);
  if (initialValues && initialValues !== synced) {
    setSynced(initialValues);
    setValue(initialValues);
  }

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
    <div className="flex flex-col gap-2 @xl:flex-row @xl:items-stretch">
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 @xl:grid-cols-[1fr_auto_1fr_auto_1fr] @xl:items-stretch @xl:gap-0">
        {PARTS.map((p, i) => (
          <div key={p.key} className="contents">
            {i > 0 && (
              <span
                aria-hidden
                className="mb-4.5 hidden w-4 self-end border-t border-line @xl:block"
              />
            )}
            <ClaimPartPicker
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
        <Button
          variant="outline"
          className="shrink-0 sm:self-end"
          onClick={() => {
            setValue(EMPTY);
            onSearch(EMPTY);
          }}
        >
          Clear
        </Button>
      )}
    </div>
  );
};

/** One part of the claim: its name above, then the labels that fit the other two picks. */
function ClaimPartPicker({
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
  const labels = useMemo(() => options.map((o) => o.label), [options]);
  const counts = useMemo(
    () => new Map(options.map((o) => [o.label, o.count])),
    [options],
  );
  return (
    <div className="min-w-0 space-y-1.5">
      <label
        htmlFor={id}
        className="text-xs font-medium tracking-wider text-subtle uppercase"
      >
        {label}
      </label>
      <Combobox
        items={labels}
        value={value}
        onValueChange={(next) =>
          onSelect(typeof next === "string" ? next : null)
        }
      >
        <ComboboxInput id={id} placeholder={placeholder} showClear={!!value} />
        <ComboboxContent>
          <ComboboxEmpty>
            {loading ? "Loading…" : "No options with these filters"}
          </ComboboxEmpty>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem key={item} value={item}>
                <span className="truncate">{item}</span>
                <span className="ml-auto shrink-0 text-xs text-subtle">
                  {counts.get(item)}{" "}
                  {counts.get(item) === 1 ? "claim" : "claims"}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
