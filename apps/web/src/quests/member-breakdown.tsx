import { addressGradient } from "@/components/account-picker";

/** A member's share of its vote on an entry, as a whole percentage ("<1" under half a percent). */
const percent = (share: number) => {
  const p = Math.abs(share) * 100;
  return p > 0 && p < 0.5 ? "<1" : String(Math.round(p));
};

/**
 * Inside an entry's card: how much of its vote each member gave to this entry.
 * A member's stake on the quest counts as 100%, whatever the amount; FOR is a
 * positive share, AGAINST a negative one (lib/quest/score-standings.ts
 * `memberVotes`).
 */
export function MemberBreakdown({
  votes,
  nameOf,
}: {
  /** member address → signed share of its vote on this entry */
  votes: ReadonlyMap<string, number> | undefined;
  nameOf: (address: string) => string;
}) {
  const rows = [...(votes ?? [])]
    .filter(([, share]) => share !== 0)
    .sort((a, b) => b[1] - a[1]);
  return (
    <div className="border-t border-edge pt-3">
      <p className="font-sans text-xs font-medium tracking-widest text-subtle uppercase">
        Members’ votes{rows.length > 0 && ` (${rows.length})`}
      </p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-subtle">
          No member staked on this entry.
        </p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {rows.map(([account, share]) => (
            <li
              key={account}
              title={`${account}: ${percent(share)}% of their vote ${share > 0 ? "FOR" : "AGAINST"}`}
              className={`inline-flex items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-xs ${
                share > 0
                  ? "border-primary/30 bg-primary/10"
                  : "border-warning/30 bg-warning/10"
              }`}
            >
              <span
                className="h-5 w-5 shrink-0 rounded-full"
                style={{ background: addressGradient(account) }}
                aria-hidden
              />
              <span className="max-w-36 truncate text-contrast">
                {nameOf(account)}
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${share > 0 ? "text-primary" : "text-warning"}`}
              >
                {share > 0 ? "" : "−"}
                {percent(share)}%
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
