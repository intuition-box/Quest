import {
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { Badge } from "@waveso/ui/badge";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from "@waveso/ui/combobox";
import { InputGroupAddon, InputGroupText } from "@waveso/ui/input-group";
import { Search } from "lucide-react";
import { getAddress, isAddress } from "viem";

import {
  accountName,
  addressGradient,
  shortAddress,
  type AccountStatus,
} from "@/components/account";
import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { QUEST_SCOPE } from "@/quests/scope";

interface Account {
  id: string;
  label: string | null;
}

/** The options under one heading: suggestions are "Active in quests", search results have none. */
interface OptionGroup {
  heading: string | null;
  items: string[];
}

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
interface ActiveData {
  triples: Array<{
    creator: Account | null;
    positions: Array<{ account: Account | null }>;
    counter_positions: Array<{ account: Account | null }>;
  }>;
}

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

export interface AccountPickerProps {
  id: string;
  /** The picked address (checksummed) or the text typed. */
  value: string;
  onChange: (value: string) => void;
  statusOf: (address: string) => AccountStatus;
  invalid?: boolean;
  /** Suggest approved members first, as the delegate picker does (ADR 0013). */
  membersFirst?: boolean;
  /** One more line under an option, such as the signals on a delegate. */
  metaOf?: (address: string) => ReactNode;
  /** The first options listed while the list is open: what `metaOf` will be asked about. */
  onShown?: (addresses: string[]) => void;
}

/**
 * Wallet field with suggestions: click for people active in quests, type to
 * search every Intuition account by name or address, or paste an address.
 * The field keeps what is typed, so an address the indexer doesn't know
 * still counts.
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
}: AccountPickerProps) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Account | null>(null);

  const isPicked = picked !== null && picked.id === value;
  const pickedName = isPicked ? accountName(picked.label) : null;
  // a picked account reads as its name, with its address beside it
  const text = pickedName ?? value;

  const query = value.trim();
  const debounced = useDebounced(query, 250);
  const searching = debounced.length >= 2 && !isPicked;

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

  const byId = useMemo(() => new Map(options.map((a) => [a.id, a])), [options]);
  const groups: OptionGroup[] = useMemo(
    () => [
      {
        heading: searching ? null : "Active in quests",
        items: options.map((a) => a.id),
      },
    ],
    [searching, options],
  );

  // told once per distinct list: the parent reads the signals of what is on screen
  const shownKey = open
    ? options
        .slice(0, SHOWN_LIMIT)
        .map((a) => a.id)
        .join(",")
    : "";
  const tellShown = useEffectEvent((shown: string[]) => onShown?.(shown));
  useEffect(() => {
    if (shownKey) tellShown(shownKey.split(","));
  }, [shownKey]);

  const pick = (address: string) => {
    setPicked(byId.get(address) ?? { id: address, label: null });
    onChange(address);
  };

  const loading = searching
    ? search.isFetching && !search.data
    : active.isLoading;

  return (
    <Combobox
      items={groups}
      // the indexer filters: every option it returns is listed
      filter={null}
      value={isPicked ? picked.id : null}
      onValueChange={(next) => {
        if (typeof next === "string") pick(next);
      }}
      inputValue={text}
      onInputValueChange={(next, { reason }) => {
        // only typing changes the text: picking is handled above, and the
        // field keeps an address typed in when the list closes
        if (reason !== "input-change") return;
        setPicked(null);
        onChange(next);
      }}
      itemToStringLabel={(item) =>
        typeof item === "string"
          ? (accountName(byId.get(item)?.label) ?? item)
          : ""
      }
      open={open}
      onOpenChange={setOpen}
    >
      <ComboboxInput
        id={id}
        placeholder="Search a name or paste an address (0x…)"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        showTrigger={false}
        // an address reads in mono; a name or a search in the body font
        className={/^0x/i.test(text) ? "font-mono" : undefined}
      >
        <InputGroupAddon align="inline-start">
          {isAddress(value) ? (
            <span
              aria-hidden
              className="size-5 rounded-full"
              style={{ background: addressGradient(value) }}
            />
          ) : (
            <Search aria-hidden />
          )}
        </InputGroupAddon>
        {pickedName && (
          <InputGroupAddon align="inline-end">
            <InputGroupText className="font-mono text-xs text-subtle">
              {shortAddress(value)}
            </InputGroupText>
          </InputGroupAddon>
        )}
      </ComboboxInput>
      {/* as wide as the field: a long search wraps instead of widening the list */}
      <ComboboxContent className="w-(--anchor-width)">
        <ComboboxEmpty>
          {loading
            ? searching
              ? "Searching…"
              : "Loading…"
            : searching
              ? `No account matches “${query}”. Paste their full address.`
              : "Type a name or an address."}
        </ComboboxEmpty>
        <ComboboxList>
          {(group: OptionGroup) => (
            <ComboboxGroup key={group.heading ?? "found"} items={group.items}>
              {group.heading && <ComboboxLabel>{group.heading}</ComboboxLabel>}
              <ComboboxCollection>
                {(address: string) => (
                  <AccountOption
                    key={address}
                    account={byId.get(address) ?? { id: address, label: null }}
                    status={statusOf(address)}
                    meta={metaOf?.(address)}
                  />
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/** One account in the list: its face, its name and address, and where it stands. */
function AccountOption({
  account,
  status,
  meta,
}: {
  account: Account;
  status: AccountStatus;
  meta: ReactNode;
}) {
  const name = accountName(account.label);
  return (
    <ComboboxItem value={account.id}>
      <span
        aria-hidden
        className="size-8 shrink-0 rounded-full"
        style={{ background: addressGradient(account.id) }}
      />
      <span className="min-w-0 flex-1">
        {name ? (
          <>
            <span className="block truncate font-medium text-contrast">
              {name}
            </span>
            <span className="block font-mono text-xs text-subtle">
              {shortAddress(account.id)}
            </span>
          </>
        ) : (
          <>
            <span className="block truncate font-mono text-contrast">
              {shortAddress(account.id)}
            </span>
            <span className="block text-xs text-subtle">No name</span>
          </>
        )}
        {meta}
      </span>
      {status === "member" ? (
        <Badge>Member</Badge>
      ) : status === "nominated" ? (
        <Badge variant="outline">Nominated</Badge>
      ) : null}
    </ComboboxItem>
  );
}
