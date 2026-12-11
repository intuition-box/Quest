import { useId, useState } from "react";

import type { Relation } from "@intuition-box/core/delegation/atlas-signals";
import {
  NO_FILTERS,
  filterCount,
  toggled,
  type DelegateFilters as Filters,
  type FilterOption,
  type FilterOptions,
} from "@intuition-box/core/delegation/delegate-filters";

import { PROOF_ORDER } from "@/delegation/delegate-card";

/** The sliders, named and ordered as the counts on a card. */
const SLIDER_TEXT: Record<Relation, string> = {
  trust: "Trusted by",
  collaborates: "Collaborated with",
  interacted: "Interacted with",
  follow: "Followers",
};

/** The least number of people behind one relation, set on a slider that ends at the most any listed account has. */
function ProofSlider({
  relation,
  max,
  min,
  onChange,
}: {
  relation: Relation;
  max: number;
  min: number;
  onChange: (min: number) => void;
}) {
  const id = useId();
  const on = min > 0;
  // a minimum set while the list was longer stays reachable
  const end = Math.max(max, min, 1);
  return (
    <div className={max === 0 && !on ? "opacity-40" : ""}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <label htmlFor={id} className={on ? "text-white" : "text-white/70"}>
          {SLIDER_TEXT[relation]}
        </label>
        <output
          htmlFor={id}
          className={`font-mono text-xs tabular-nums ${on ? "text-ib-brand" : "text-white/40"}`}
        >
          {on ? `${min} or more` : "any"}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={end}
        step={1}
        value={min}
        disabled={max === 0 && !on}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-valuetext={on ? `${min} or more` : "any"}
        className="mt-1.5 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/10 accent-ib-brand disabled:cursor-not-allowed"
        style={{
          background: `linear-gradient(to right, rgb(255 255 255 / 0.45) ${(min / end) * 100}%, rgb(255 255 255 / 0.1) ${(min / end) * 100}%)`,
        }}
      />
      <div
        aria-hidden
        className="mt-1 flex justify-between font-mono text-[10px] text-white/30"
      >
        <span>0</span>
        <span>{end}</span>
      </div>
    </div>
  );
}
/** Skills or tools listed before "Show all". */
const SHOWN = 8;

function Group<T extends string>({
  title,
  options,
  ticked,
  onToggle,
  text = (v) => v,
  empty,
}: {
  title: string;
  options: FilterOption<T>[];
  ticked: readonly T[];
  onToggle: (value: T) => void;
  text?: (value: T) => string;
  empty: string;
}) {
  const [all, setAll] = useState(false);
  // a ticked value stays in view when the list is cut
  const listed = all
    ? options
    : options.filter((o, i) => i < SHOWN || ticked.includes(o.value));
  return (
    <fieldset>
      <legend className="text-[11px] font-medium tracking-[0.14em] text-white/45 uppercase">
        {title}
      </legend>
      {options.length === 0 ? (
        <p className="mt-2 text-xs text-white/35">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-0.5">
          {listed.map((o) => {
            const on = ticked.includes(o.value);
            return (
              <li key={o.value}>
                <label
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-white/5 ${on ? "text-white" : "text-white/70"} ${o.accounts === 0 && !on ? "opacity-40" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => onToggle(o.value)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden
                    className={`grid h-4 w-4 shrink-0 place-items-center rounded border peer-focus-visible:ring-2 peer-focus-visible:ring-ib-brand/60 ${on ? "border-ib-brand bg-ib-brand text-ib-brand-dark" : "border-white/25"}`}
                  >
                    {on && (
                      <svg
                        viewBox="0 0 12 12"
                        className="h-2.5 w-2.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M2.5 6.5 5 9l4.5-5.5" />
                      </svg>
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {text(o.value)}
                  </span>
                  <span className="font-mono text-xs text-white/40 tabular-nums">
                    {o.accounts}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {options.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-1.5 ml-2 text-xs text-white/50 underline-offset-4 hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
        >
          {all ? "Show fewer" : `Show all ${options.length}`}
        </button>
      )}
    </fieldset>
  );
}

/**
 * The filters beside the list of delegates (user, 2026-12-08): a minimum of
 * people behind each kind of social proof, set on a slider, then skills and
 * tools, each showing how many of the listed accounts have it. All as Atlas
 * attests them. Folded behind a button on a narrow screen.
 */
export function DelegateFilters({
  options,
  value,
  onChange,
  loading,
}: {
  options: FilterOptions;
  value: Filters;
  onChange: (value: Filters) => void;
  loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const active = filterCount(value);
  return (
    <aside
      aria-label="Filters"
      className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto lg:pr-1"
    >
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden lg:hidden"
        >
          Filters{active > 0 ? ` (${active})` : ""}
        </button>
        <h3 className="hidden text-sm font-medium text-white lg:block">
          Filter by Atlas data
        </h3>
        {active > 0 && (
          <button
            type="button"
            onClick={() => onChange(NO_FILTERS)}
            className="text-xs text-white/55 underline-offset-4 hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
          >
            Clear {active}
          </button>
        )}
      </div>
      <div className={`mt-4 space-y-6 ${open ? "" : "hidden"} lg:block`}>
        {loading && <p className="text-xs text-white/45">Reading Atlas…</p>}
        <fieldset>
          <legend className="text-[11px] font-medium tracking-[0.14em] text-white/45 uppercase">
            Social proof, at least
          </legend>
          <div className="mt-3 space-y-4 px-2">
            {PROOF_ORDER.flatMap((r) =>
              options.proof.filter((p) => p.value === r),
            ).map((p) => (
              <ProofSlider
                key={p.value}
                relation={p.value}
                max={p.max}
                min={value.proof[p.value]}
                onChange={(min) =>
                  onChange({
                    ...value,
                    proof: { ...value.proof, [p.value]: min },
                  })
                }
              />
            ))}
          </div>
        </fieldset>
        <Group
          title="Skills"
          options={options.skills}
          ticked={value.skills}
          onToggle={(s) =>
            onChange({ ...value, skills: toggled(value.skills, s) })
          }
          empty="No skill attested yet"
        />
        <Group
          title="Tools"
          options={options.tools}
          ticked={value.tools}
          onToggle={(t) =>
            onChange({ ...value, tools: toggled(value.tools, t) })
          }
          empty="No tool attested yet"
        />
      </div>
    </aside>
  );
}
