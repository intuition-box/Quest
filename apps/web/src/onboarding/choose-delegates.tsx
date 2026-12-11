import { useEffect, useMemo, useRef, useState } from "react";

import {
  NO_FILTERS,
  byTrust,
  filterCount,
  filterOptions,
  passesFilters,
  type DelegateFilters as Filters,
} from "@intuition-box/core/delegation/delegate-filters";
import {
  RECOMMENDED_DELEGATES,
  choiceAdvice,
  equalShareText,
  toggleDelegate,
} from "@intuition-box/core/delegation/onboarding-choice";
import { Button } from "@waveso/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@waveso/ui/input-group";
import { Search } from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";

import { accountName } from "@/components/account";
import { AccountPicker } from "@/components/account-picker";
import { DelegateCard } from "@/delegation/delegate-card";
import { useDelegateCandidates } from "@/delegation/use-delegate-candidates";
import { useDelegateReputation } from "@/delegation/use-delegate-reputation";
import { useHydrated } from "@/lib/use-hydrated";
import { useAccountNames } from "@/members/use-account-names";

import { DelegateFilters } from "./delegate-filters";

/** Cards listed at first, and added each time the end of the list is reached. */
const PAGE = 24;
/** Accounts whose reputation is read: the whole list, as long as it stays near Atlas's size. */
const READ_LIMIT = 400;
const { min: MIN, max: MAX } = RECOMMENDED_DELEGATES;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Where the count stands against the recommendation, in one line. */
function adviceLine(count: number): string {
  const advice = choiceAdvice(count);
  if (advice === "none")
    return `Pick ${MIN} to ${MAX} people. Your voice is split equally between them to start.`;
  if (advice === "few")
    return `${MIN - count} more to reach the recommended ${MIN}. With few delegates, one who stays silent costs you a large part of your voice.`;
  if (advice === "many")
    return `More than ${MAX}: each share gets small, and a share under the minimum deposit is not cast.`;
  return `Each starts with ${equalShareText(count)} of your voice. You set the exact shares next.`;
}

/** Ten slots, filled as delegates are chosen; the recommended range is marked under them. */
function ChoiceMeter({ count }: { count: number }) {
  return (
    <div aria-hidden className="w-full max-w-md">
      <div className="flex gap-1">
        {Array.from({ length: MAX }, (_, i) => (
          <span
            key={i}
            className={`h-2 flex-1 rounded-full motion-color ${i < count ? (count > MAX ? "bg-warning" : "bg-primary") : "bg-secondary"}`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex gap-1 text-xs text-subtle">
        <span style={{ flexGrow: MIN - 1, flexBasis: 0 }} />
        <span
          style={{ flexGrow: MAX - MIN + 1, flexBasis: 0 }}
          className="border-t border-line pt-1 text-center"
        >
          recommended
        </span>
      </div>
    </div>
  );
}

/**
 * The onboarding's choice of delegates (user, 2026-12-08): the people of
 * Atlas, members and the accounts that voted, the ones the most people trust
 * first, each with what the graph says about it. Above the cards, a field searches the list as it is typed (a
 * whole address that is not listed can be added); beside them, filters on
 * Atlas's social proof, skills and tools. Choosing
 * signs nothing; the set is handed to "My delegates", split in equal parts.
 */
export function ChooseDelegates({
  chosen,
  onChange,
  wallet,
  onContinue,
  onBack,
}: {
  chosen: Address[];
  onChange: (chosen: Address[]) => void;
  wallet?: Address;
  onContinue: () => void;
  onBack: () => void;
}) {
  const { candidates, memberCount, isLoading, error } =
    useDelegateCandidates(wallet);
  const [typed, setTyped] = useState("");
  const members = useMemo(
    () => new Set(candidates.filter((c) => c.member).map((c) => c.account)),
    [candidates],
  );
  const isMember = useMemo(
    () => (a: string) => isAddress(a) && members.has(getAddress(a)),
    [members],
  );

  // chosen through the search and not among the suggestions: listed first, so they can be taken out
  const listed = useMemo(
    () => new Set(candidates.map((c) => c.account)),
    [candidates],
  );
  const extras = useMemo(
    () => chosen.filter((a) => !listed.has(a)),
    [chosen, listed],
  );
  const shown = useMemo(
    () => [
      ...extras.map((account) => ({
        account,
        label: null as string | null,
        quests: 0,
        member: false,
        attestations: 0,
      })),
      ...candidates,
    ],
    [extras, candidates],
  );
  const names = useAccountNames(shown.map((c) => c.account));
  const nameOf = (c: { account: Address; label: string | null }) =>
    accountName(c.label) ?? names.nameOf(c.account);

  // every account listed is read at once, so that the filters cover the whole list
  const read = useMemo(
    () => shown.slice(0, READ_LIMIT).map((c) => c.account),
    [shown],
  );
  const reputation = useDelegateReputation({ delegates: read, isMember });
  const atlasOf = (a: Address) => reputation.of(a).atlas;
  const options = filterOptions(shown.map((c) => atlasOf(c.account)));

  // the search, as typed (a part of a name or of an address), and the filters ticked beside the list
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const asked = query.trim().toLowerCase();
  const narrowed = !!asked || filterCount(filters) > 0;
  // the most trusted first; an account chosen from outside the list stays on top
  const ranked = [
    ...shown.slice(0, extras.length),
    ...byTrust(shown.slice(extras.length), (c) => atlasOf(c.account)),
  ];
  const matching = ranked.filter(
    (c) =>
      (!asked ||
        nameOf(c).toLowerCase().includes(asked) ||
        c.account.toLowerCase().includes(asked)) &&
      passesFilters(atlasOf(c.account), filters),
  );
  const [limit, setLimit] = useState(PAGE);
  // with nothing narrowing the list, the chosen stay listed whatever the page
  // no observer (an old browser): everything is listed
  const unpaged = useHydrated() && typeof IntersectionObserver === "undefined";
  const visible = matching.filter(
    (c, i) => unpaged || i < limit || (!narrowed && chosen.includes(c.account)),
  );
  const more = matching.length > visible.length;
  // lazy loading (user, 2026-12-08): the next cards come when the end of the list nears the screen
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!more || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) =>
        entries.some((e) => e.isIntersecting) && setLimit((n) => n + PAGE),
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
    // observed again after each page, so a list still short of the screen keeps filling
  }, [more, visible.length]);

  const count = chosen.length;
  const advice = choiceAdvice(count);
  const self = wallet ? getAddress(wallet) : null;
  const typedSelf =
    isAddress(typed.trim()) && getAddress(typed.trim()) === self;
  // a whole address typed in the filter: one that is not listed can be added as it is
  const askedAddress = isAddress(query.trim())
    ? getAddress(query.trim())
    : null;
  const askedSelf = !!askedAddress && askedAddress === self;
  const canAdd =
    !!askedAddress &&
    !askedSelf &&
    !shown.some((c) => c.account === askedAddress);

  const onPick = (value: string) => {
    const address = isAddress(value.trim()) ? getAddress(value.trim()) : null;
    if (!address || address === self) return setTyped(value);
    if (!chosen.includes(address)) onChange([...chosen, address]);
    setTyped("");
    setQuery("");
  };

  return (
    <section aria-labelledby="choose-title">
      <div className="flex flex-col gap-6 @4xl:flex-row @4xl:items-start @4xl:justify-between @4xl:gap-10">
        <div className="min-w-0">
          <h2
            id="choose-title"
            className="text-2xl font-semibold tracking-tight text-contrast sm:text-3xl"
          >
            Choose your delegates
          </h2>
          <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
            They stake small amounts for you on every quest: beside your own
            vote when you cast one, as your whole vote when you don’t. Nothing
            is signed here, and you can change the list at any time.
          </p>
        </div>
        <div className="w-full shrink-0 @4xl:w-104">
          <ChoiceMeter count={count} />
          <p
            role="status"
            aria-label="Your choice"
            className={`mt-2 text-sm ${advice === "many" ? "text-warning" : "text-muted"}`}
          >
            <span className="font-mono text-contrast tabular-nums">
              {count}
            </span>{" "}
            chosen. {adviceLine(count)}
          </p>
          <div className="mt-3 flex items-center gap-3">
            <Button variant="outline" onClick={onBack}>
              How it works
            </Button>
            <Button disabled={count === 0} onClick={onContinue}>
              {count === 0
                ? "Choose at least one"
                : `Continue with ${plural(count, "delegate", "delegates")}`}
            </Button>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-6 @3xl:grid-cols-[15rem_minmax(0,1fr)]">
        <DelegateFilters
          options={options}
          value={filters}
          onChange={(f) => {
            setFilters(f);
            setLimit(PAGE);
          }}
          loading={reputation.isLoading}
        />
        {/* the list goes two-up by its own width, beside the filters */}
        <div className="@container min-w-0">
          <InputGroup size="lg">
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              id="onboarding-filter"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
              aria-label="Search the list by name or address"
              placeholder={`Search ${shown.length} people by name or address (0x…)`}
              autoComplete="off"
              spellCheck={false}
            />
            {narrowed && (
              <InputGroupAddon align="inline-end">
                <InputGroupText
                  role="status"
                  aria-label="Matches"
                  className="tabular-nums"
                >
                  {matching.length} of {shown.length}
                </InputGroupText>
              </InputGroupAddon>
            )}
          </InputGroup>
          {askedSelf && (
            <p role="alert" className="mt-5 text-sm text-danger">
              That is your own wallet: your own vote is already yours.
            </p>
          )}
          {canAdd && askedAddress && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-line px-5 py-4 text-sm text-muted">
              <span>
                <span className="font-mono text-contrast">{askedAddress}</span>{" "}
                is not on the list.
              </span>
              <Button
                size="sm"
                onClick={() => {
                  onChange([...chosen, askedAddress]);
                  setQuery("");
                }}
              >
                Add as a delegate
              </Button>
            </div>
          )}
          {error ? (
            <p role="alert" className="mt-6 text-sm text-danger">
              The suggestions couldn’t be read:{" "}
              {
                (error instanceof Error ? error.message : String(error)).split(
                  "\n",
                )[0]
              }
              . Paste an address above to add an account.
            </p>
          ) : isLoading && shown.length === 0 ? (
            <p className="mt-6 text-sm text-muted">
              Reading Atlas, members and voters…
            </p>
          ) : matching.length === 0 ? (
            !canAdd &&
            !askedSelf && (
              <div className="mt-6 rounded-lg border border-dashed border-edge px-5 py-6 text-sm text-muted">
                <p>
                  {asked
                    ? `Nobody on the list matches “${query.trim()}”${filterCount(filters) > 0 ? " with these filters" : ""}.`
                    : filterCount(filters) > 0
                      ? "Nobody on the list passes these filters."
                      : "Nobody is listed yet."}{" "}
                  Search every Intuition account by name:
                </p>
                <div className="mt-3 max-w-md">
                  <AccountPicker
                    id="onboarding-search"
                    value={typed}
                    onChange={onPick}
                    statusOf={(a) => (isMember(a) ? "member" : undefined)}
                    membersFirst
                    invalid={typedSelf}
                  />
                </div>
                {typedSelf && (
                  <p role="alert" className="mt-1.5 text-xs text-danger">
                    That is your own wallet: your own vote is already yours.
                  </p>
                )}
              </div>
            )
          ) : (
            <ul className="mt-4 grid grid-flow-dense items-start gap-3 @2xl:grid-cols-2">
              {visible.map((c) => (
                <DelegateCard
                  key={c.account}
                  account={c.account}
                  name={nameOf(c)}
                  member={c.member}
                  quests={c.quests}
                  reputation={reputation.of(c.account)}
                  memberCount={memberCount}
                  chosen={chosen.includes(c.account)}
                  share={equalShareText(count)}
                  onToggle={() => onChange(toggleDelegate(chosen, c.account))}
                />
              ))}
            </ul>
          )}
          {/* more cards are added as the end of the list comes into view */}
          {more && <div ref={sentinel} aria-hidden className="h-24" />}
        </div>
      </div>
    </section>
  );
}
