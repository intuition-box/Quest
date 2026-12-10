import { useId, useState, type ReactNode } from "react";

import type {
  Attribute,
  Relation,
} from "@intuition-box/core/delegation/atlas-signals";
import {
  LOADED_SHARE,
  memberShare,
} from "@intuition-box/core/delegation/voices-carried";
import type { Address } from "viem";

import { addressGradient, shortAddress } from "@/components/account-picker";

import {
  Attributes,
  Faces,
  Named,
  isAttested,
  useAttesterNames,
} from "./delegate-reputation";
import type { DelegateReputation } from "./use-delegate-reputation";

/** Skills or tools named on the card before "+n". */
const CHIPS = 4;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Skills or tools as chips on one line, whatever their number: the name and how many endorse it; the rest counted. */
function Chips({ title, list }: { title: string; list: Attribute[] }) {
  return (
    <div className="flex h-7 items-center gap-1.5 overflow-hidden">
      <span className="mr-1 w-11 shrink-0 text-[10px] font-medium tracking-[0.14em] text-white/40 uppercase">
        {title}
      </span>
      {list.length === 0 && (
        <span className="text-xs text-white/25">None attested</span>
      )}
      {list.slice(0, CHIPS).map((a) => (
        <span
          key={a.label}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-white/85"
        >
          <span className="truncate">{a.label}</span>
          {a.for.accounts.length > 0 && (
            <span className="font-mono text-[11px] text-ib-brand">
              +{a.for.accounts.length}
            </span>
          )}
          {a.against.accounts.length > 0 && (
            <span className="font-mono text-[11px] text-ib-orange">
              −{a.against.accounts.length}
            </span>
          )}
        </span>
      ))}
      {list.length > CHIPS && (
        <span className="shrink-0 text-xs text-white/45">
          +{list.length - CHIPS}
        </span>
      )}
    </div>
  );
}

const NOBODY = { accounts: [], members: [] };

/** What a count is, under it, in the user's words (2026-12-08). No second number; a green ring on a face marks a member. */
export const PROOF_TEXT: Record<Relation, string> = {
  trust: "trusted by",
  collaborates: "collaborated with",
  interacted: "interacted with",
  follow: "followers",
};
/** The order of the four counts, as the user set it (2026-12-08). */
export const PROOF_ORDER: readonly Relation[] = [
  "trust",
  "collaborates",
  "follow",
  "interacted",
];

/**
 * One candidate in the onboarding's choice (user, 2026-12-08). Atlas leads:
 * who trusts, follows, worked with the account, then its skills and tools,
 * which matter most when choosing. Its votes on Quest are a footer.
 * "Expand" grows the same blocks in place, the card taking the whole row:
 * the people behind each count by name, each skill and tool with who
 * endorses it. Nothing is said twice; "Collapse" stays at the bottom right. Every card has the same height, closed: the four counts and the two
 * lines are always there, empty when Atlas says nothing.
 *
 * The same card shows a person wherever Quest lists one (ADR 0084): without
 * `onToggle` there is nothing to choose, the header is plain, and `children`
 * holds what the page says beside the person (the voices it gives, …).
 */
export function DelegateCard({
  account,
  name,
  member,
  quests,
  reputation,
  memberCount,
  chosen = false,
  share = "",
  onToggle,
  badge = "Member",
  href,
  children,
}: {
  account: Address;
  name: string;
  member: boolean;
  /** Quests the account voted on. */
  quests: number;
  reputation: DelegateReputation;
  memberCount: number;
  chosen?: boolean;
  /** The share it starts with, shown once chosen. */
  share?: string;
  /** Choosing the person (the onboarding); without it the card only shows them. */
  onToggle?: () => void;
  /** The pill a member wears. */
  badge?: string;
  /** Where the address line links to (an explorer page), on a card with nothing to choose. */
  href?: string;
  /** What the page shows under the person, above the footer. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const { carried, atlas } = reputation;
  const attested = isAttested(atlas);
  // the attesters' names are read only once the card is opened
  const nameOf = useAttesterNames(open ? atlas : undefined, reputation.names);
  const loaded = !!carried && memberShare(carried, memberCount) > LOADED_SHARE;

  const history = [
    quests > 0
      ? `Voted on ${plural(quests, "quest", "quests")}`
      : "No vote on a quest yet",
    carried && carried.voices > 0
      ? `carries ${plural(carried.voices, "voice", "voices")}${carried.members > 0 ? `, ${carried.members} from members` : ""}`
      : null,
  ].filter(Boolean);

  const named = name !== shortAddress(account);
  // the avatar, the name and the address: inside the toggle when choosing, plain otherwise
  const person = (
    <>
      <span
        aria-hidden
        className={`shrink-0 rounded-full ring-2 ${member ? "ring-ib-brand" : "ring-transparent"} h-10 w-10`}
        style={{ background: addressGradient(account) }}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {/* an address in place of a name is data: mono, outside the onboarding's choice */}
          <span
            className={`truncate font-medium text-white ${!named && !onToggle ? "font-mono" : ""}`}
          >
            {name}
          </span>
          {member && (
            <span className="shrink-0 rounded-full bg-ib-brand/10 px-2 py-0.5 text-[11px] font-medium text-ib-brand">
              {badge}
            </span>
          )}
        </span>
        {href && !onToggle ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            title={account}
            className={`block truncate text-xs text-white/40 hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-ib-brand/40 focus-visible:outline-hidden ${named ? "font-mono" : ""}`}
          >
            {named ? shortAddress(account) : "View on explorer ↗"}
          </a>
        ) : (
          <span className="block truncate font-mono text-xs text-white/40">
            {named ? shortAddress(account) : "No name on Intuition"}
          </span>
        )}
      </span>
      {chosen && (
        <span className="shrink-0 font-mono text-sm text-ib-brand tabular-nums">
          {share}
        </span>
      )}
    </>
  );

  return (
    <li
      className={`flex min-w-0 flex-col rounded-2xl border transition-colors ${open ? "xl:col-span-2" : ""} ${chosen ? "border-ib-brand/60 bg-ib-brand/[0.06]" : "border-white/10 bg-ib-card hover:border-white/25"}`}
    >
      {onToggle ? (
        <button
          type="button"
          aria-pressed={chosen}
          onClick={onToggle}
          className={`flex w-full items-center gap-3 rounded-2xl px-4 pt-4 text-left focus-visible:ring-2 focus-visible:ring-ib-brand/50 focus-visible:outline-hidden`}
        >
          <span
            aria-hidden
            className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${chosen ? "border-ib-brand bg-ib-brand text-ib-brand-dark" : "border-white/25"}`}
          >
            {chosen && (
              <svg
                viewBox="0 0 12 12"
                className="h-3 w-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2.5 6.5 5 9l4.5-5.5" />
              </svg>
            )}
          </span>
          {person}
        </button>
      ) : (
        <div className="flex w-full items-center gap-3 px-4 pt-4">{person}</div>
      )}

      <div id={detailsId} className="space-y-3 px-4 pt-3 pb-3">
        <dl
          className={`grid grid-cols-2 gap-2 ${open ? "items-start xl:grid-cols-4" : ""}`}
        >
          {PROOF_ORDER.map((r) => {
            const who = atlas?.[r] ?? NOBODY;
            const n = who.accounts.length;
            return (
              <div
                key={r}
                className="min-w-0 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2"
              >
                <dt className="flex h-[18px] items-center justify-between gap-2">
                  <span
                    className={`font-mono text-lg leading-none tabular-nums ${n > 0 ? "text-white" : "text-white/25"}`}
                  >
                    {n}
                  </span>
                  {/* closed, faces stand for the people; opened, they are named below */}
                  {n > 0 && !open && <Faces who={who} size={16} />}
                </dt>
                <dd
                  className={`mt-1 truncate text-xs ${n > 0 ? "text-white/55" : "text-white/30"}`}
                >
                  {PROOF_TEXT[r]}
                </dd>
                {open && n > 0 && (
                  <dd className="-mx-1 mt-2.5 flex max-h-56 flex-col gap-1.5 overflow-y-auto border-t border-white/[0.07] px-1 pt-3 pb-1 text-xs">
                    <Named who={who} nameOf={nameOf} />
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
        {open && atlas ? (
          <div className="grid gap-x-8 gap-y-4 pt-1 text-xs text-white/60 md:grid-cols-2">
            <Attributes title="Skills" list={atlas.skills} nameOf={nameOf} />
            <Attributes title="Tools" list={atlas.tools} nameOf={nameOf} />
            {loaded && (
              <p role="note" className="text-amber-400 md:col-span-2">
                Already carries the voices of {carried.members} of the{" "}
                {memberCount} members.
                {/* the advice is for choosing: only where one chooses (ADR 0086) */}
                {onToggle &&
                  " Choosing someone else too keeps more people deciding."}
              </p>
            )}
            <p className="text-[11px] text-white/35 md:col-span-2">
              Attestations minted on Intuition, mainnet and testnet together, as
              Atlas writes them. Members are in green. +2 is two endorsements,
              −1 one opposition.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <Chips title="Skills" list={atlas?.skills ?? []} />
            <Chips title="Tools" list={atlas?.tools ?? []} />
          </div>
        )}
      </div>

      {children && (
        <div className="border-t border-white/[0.07] px-4 py-3">{children}</div>
      )}

      <div className="mt-auto flex h-11 items-center justify-between gap-3 border-t border-white/[0.07] px-4 text-xs text-white/45">
        <span
          className={`truncate ${loaded ? "text-amber-400" : ""}`}
          title={
            loaded
              ? `Already carries the voices of ${carried.members} of the ${memberCount} members`
              : undefined
          }
        >
          {history.join(" · ")}
        </span>
        {attested && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 font-medium text-white/80 transition-colors hover:border-white/30 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-hidden"
          >
            {open ? "Collapse" : "Expand"}
            <svg
              aria-hidden
              viewBox="0 0 12 12"
              className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.5 4.5 6 8l3.5-3.5" />
            </svg>
          </button>
        )}
      </div>
    </li>
  );
}
