import { useState } from "react";

import {
  RELATIONS,
  type AtlasSignals,
  type Attribute,
  type Relation,
  type Who,
} from "@intuition-box/core/delegation/atlas-signals";
import {
  LOADED_SHARE,
  memberShare,
} from "@intuition-box/core/delegation/voices-carried";

import { addressGradient } from "@/components/account-picker";

import { isAttested } from "./is-attested";
import { namedFirst } from "./named-first";
import { useAttesterNames } from "./use-attester-names";
import type { DelegateReputation as Reputation } from "./use-delegate-reputation";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * Each relation: the label beside its count, the verb of the claim behind it
 * ("I trust zet.box", as Atlas words its attestations), and the picker's short form.
 * The delegate is always named: nothing says whether it is a he, a she or a team.
 */
const RELATION_TEXT: Record<
  Relation,
  { stat: (n: number) => string; verb: string; chip: (n: number) => string }
> = {
  trust: { stat: () => "trust", verb: "trust", chip: (n) => `trusted by ${n}` },
  follow: {
    stat: (n) => (n === 1 ? "follower" : "followers"),
    verb: "follow",
    chip: (n) => `followed by ${n}`,
  },
  interacted: {
    stat: () => "interacted",
    verb: "interacted with",
    chip: (n) => `${n} interacted`,
  },
  collaborates: {
    stat: (n) => (n === 1 ? "collaborator" : "collaborators"),
    verb: "collaborate with",
    chip: (n) => plural(n, "collaborator", "collaborators"),
  },
};

/** People listed per relation before "Show all". */
const PEOPLE_SHOWN = 8;
/** Skills or tools listed before "Show all". */
const ATTRIBUTES_SHOWN = 6;
/** Faces stacked beside a count. */
const FACES = 4;

const eyebrow = "text-xs font-medium uppercase tracking-widest text-subtle";

/**
 * One compact line for a suggestion in the picker: voices carried, trust,
 * followers and skills. Nothing while a number is unread or zero, so most
 * rows stay bare.
 */
export function ReputationChips({ reputation }: { reputation: Reputation }) {
  const { carried, atlas } = reputation;
  const parts: string[] = [];
  if (carried && carried.voices > 0)
    parts.push(`carries ${plural(carried.voices, "voice", "voices")}`);
  if (atlas) {
    for (const r of ["trust", "follow"] as const)
      if (atlas[r].accounts.length > 0)
        parts.push(RELATION_TEXT[r].chip(atlas[r].accounts.length));
    if (atlas.skills.length > 0)
      parts.push(plural(atlas.skills.length, "skill", "skills"));
  }
  if (parts.length === 0) return null;
  return (
    <span className="block truncate text-xs text-subtle">
      {parts.join(" · ")}
    </span>
  );
}

/** An account as its colour: the same gradient as its avatar elsewhere, ringed in green for a member. */
function Face({
  address,
  member,
  size = 16,
}: {
  address: string;
  member: boolean;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 rounded-full ring-2 ${member ? "ring-primary" : "ring-surface"}`}
      style={{
        width: size,
        height: size,
        background: addressGradient(address),
      }}
    />
  );
}

/** The first faces of a list, overlapping: who is behind a number, at a glance. */
export function Faces({ who, size = 16 }: { who: Who; size?: number }) {
  const members = new Set(who.members);
  return (
    <span
      aria-hidden
      className="inline-flex items-center"
      style={{ paddingLeft: size / 4 }}
    >
      {who.accounts.slice(0, FACES).map((a) => (
        <span key={a} className="inline-flex" style={{ marginLeft: -size / 4 }}>
          <Face address={a} member={members.has(a)} size={size} />
        </span>
      ))}
    </span>
  );
}

/** One relation, opened: the claim ("I trust zet.box") and every account that made it, by name. */
function People({
  verb,
  about,
  who,
  nameOf,
}: {
  verb: string;
  about: string;
  who: Who;
  nameOf: (address: string) => string;
}) {
  const [all, setAll] = useState(false);
  const members = new Set(who.members);
  const ordered = namedFirst(who.accounts, nameOf);
  const shown = all ? ordered : ordered.slice(0, PEOPLE_SHOWN);
  const hidden = who.accounts.length - shown.length;
  return (
    <div>
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {/* the claim these accounts made, as the triple it is on the graph */}
        <span className="inline-flex items-center divide-x divide-line overflow-hidden rounded-md border border-edge bg-secondary/50 text-xs">
          <span className="px-1.5 py-0.5 text-muted">I</span>
          <span className="px-1.5 py-0.5 text-muted">{verb}</span>
          <span className="px-1.5 py-0.5 font-medium text-contrast">
            {about}
          </span>
        </span>
        <span className="font-mono text-muted">{who.accounts.length}</span>
        {who.members.length > 0 && (
          <span className="text-primary/80">
            {plural(who.members.length, "member", "members")}
          </span>
        )}
      </p>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {shown.map((a) => (
          <li key={a} title={a} className="inline-flex items-center gap-1.5">
            <Face address={a} member={members.has(a)} />
            <span className={members.has(a) ? "text-primary" : "text-contrast"}>
              {nameOf(a)}
            </span>
          </li>
        ))}
        {(hidden > 0 || all) && who.accounts.length > PEOPLE_SHOWN && (
          <li>
            <button
              type="button"
              onClick={() => setAll((v) => !v)}
              className="rounded text-muted underline decoration-line underline-offset-4 motion-color hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
            >
              {all ? "Show fewer" : `Show all ${who.accounts.length}`}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** The accounts of a list, each as its face and name, members in green. */
export function Named({
  who,
  nameOf,
}: {
  who: Who;
  nameOf: (address: string) => string;
}) {
  const members = new Set(who.members);
  return (
    <>
      {namedFirst(who.accounts, nameOf).map((a) => (
        <span
          key={a}
          title={a}
          className="inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Face address={a} member={members.has(a)} size={14} />
          <span className={members.has(a) ? "text-primary" : "text-muted"}>
            {nameOf(a)}
          </span>
        </span>
      ))}
    </>
  );
}

/**
 * Skills or tools, one line each: the name, how many endorse and oppose it,
 * then who, by name. The most endorsed come first; a long list opens on demand.
 */
export function Attributes({
  title,
  list,
  nameOf,
}: {
  title: string;
  list: Attribute[];
  nameOf: (address: string) => string;
}) {
  const [all, setAll] = useState(false);
  if (list.length === 0) return null;
  const shown = all ? list : list.slice(0, ATTRIBUTES_SHOWN);
  return (
    <div>
      <p className={eyebrow}>
        {title}{" "}
        <span className="font-mono tracking-normal text-muted">
          {list.length}
        </span>
      </p>
      <ul className="mt-2 grid grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        {shown.map((a) => {
          const endorsed = a.for.accounts.length;
          const opposed = a.against.accounts.length;
          return (
            <li
              key={a.label}
              className="col-span-3 grid grid-cols-subgrid items-center"
            >
              <span
                className={`truncate font-medium ${endorsed > 0 ? "text-contrast" : "text-muted"}`}
              >
                {a.label}
              </span>
              {/* the tally: endorsements, then oppositions */}
              <span className="font-mono text-xs whitespace-nowrap tabular-nums">
                {endorsed > 0 && (
                  <span className="text-primary">+{endorsed}</span>
                )}
                {endorsed > 0 && opposed > 0 && (
                  <span className="text-subtle"> / </span>
                )}
                {opposed > 0 && (
                  <span className="text-warning">−{opposed}</span>
                )}
                {endorsed + opposed === 0 && (
                  <span className="text-subtle">—</span>
                )}
              </span>
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                {endorsed + opposed === 0 && (
                  <span className="text-subtle">claimed, not endorsed yet</span>
                )}
                <Named who={a.for} nameOf={nameOf} />
                {opposed > 0 && (
                  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-xs tracking-widest text-warning/80 uppercase">
                      against
                    </span>
                    <Named who={a.against} nameOf={nameOf} />
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {list.length > ATTRIBUTES_SHOWN && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-2 rounded text-muted underline decoration-line underline-offset-4 motion-color hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
        >
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
    </div>
  );
}

/**
 * Every attestation on one account, opened: the people behind each relation
 * under the claim they made, then the skills and tools with who endorses or
 * opposes each.
 */
export function AtlasDetails({
  atlas,
  names,
  name,
}: {
  atlas: AtlasSignals;
  names: Readonly<Record<string, string>>;
  name: string;
}) {
  const nameOf = useAttesterNames(atlas, names);
  const relations = RELATIONS.filter((r) => atlas[r].accounts.length > 0);
  return (
    <div className="grid gap-x-8 gap-y-5 rounded-lg border border-edge bg-foundation p-4 text-xs text-muted md:grid-cols-2">
      {relations.length > 0 && (
        <div className="space-y-4">
          {relations.map((r) => (
            <People
              key={r}
              verb={RELATION_TEXT[r].verb}
              about={name}
              who={atlas[r]}
              nameOf={nameOf}
            />
          ))}
        </div>
      )}
      {atlas.skills.length + atlas.tools.length > 0 && (
        <div className="space-y-4">
          <Attributes title="Skills" list={atlas.skills} nameOf={nameOf} />
          <Attributes title="Tools" list={atlas.tools} nameOf={nameOf} />
        </div>
      )}
      <p className="text-xs text-subtle md:col-span-2">
        Attestations minted on Intuition, mainnet and testnet together, as Atlas
        writes them. Those not minted yet show on atlas.box only. Anyone can
        make one; members are in green. +2 is two endorsements, −1 one
        opposition.
      </p>
    </div>
  );
}

/**
 * The signals on one delegate (spec/brainstorm/delegate-picker-signals.md):
 * the voices it carries now, and what Atlas's attestations say of it on the
 * Intuition graph. A strip of counts, each with the faces behind it, opens
 * to the people by name, under the claim they made ("I trust zet.box"), and
 * to the delegate's skills and tools with who endorses or opposes each. Members are in green: they are one per person,
 * the other accounts are not. A delegate already carrying more than a
 * quarter of the members' voices gets a note, never a block.
 */
export function DelegateReputation({
  reputation,
  memberCount,
  name,
}: {
  reputation: Reputation;
  memberCount: number;
  /** The delegate as it is named on the page: its Intuition name, or its short address. */
  name: string;
}) {
  const { carried, atlas } = reputation;
  if (!carried && !atlas) return null;
  const share = memberShare(carried, memberCount);
  const relations = atlas
    ? RELATIONS.filter((r) => atlas[r].accounts.length > 0)
    : [];
  const attested = isAttested(atlas);

  const stat = (count: number, label: string, faces?: Who, key?: string) => (
    <span key={key} className="inline-flex items-center gap-2">
      {faces && <Faces who={faces} />}
      <span className="font-mono text-sm text-contrast tabular-nums">
        {count}
      </span>
      <span className="text-muted">{label}</span>
    </span>
  );
  const strip = (
    <span className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {carried &&
        (carried.voices === 0 ? (
          <span className="text-subtle">Carries no voice yet</span>
        ) : (
          stat(
            carried.voices,
            `${carried.voices === 1 ? "voice" : "voices"} carried${carried.members > 0 ? `, ${carried.members} from members` : ""}`,
          )
        ))}
      {atlas &&
        relations.map((r) =>
          stat(
            atlas[r].accounts.length,
            RELATION_TEXT[r].stat(atlas[r].accounts.length),
            atlas[r],
            r,
          ),
        )}
      {atlas &&
        atlas.skills.length > 0 &&
        stat(
          atlas.skills.length,
          atlas.skills.length === 1 ? "skill" : "skills",
        )}
      {atlas &&
        atlas.tools.length > 0 &&
        stat(atlas.tools.length, atlas.tools.length === 1 ? "tool" : "tools")}
      {atlas && !attested && (
        <span className="text-subtle">No attestation on Atlas yet</span>
      )}
    </span>
  );

  return (
    <div className="space-y-2 text-xs text-muted">
      {!attested ? (
        strip
      ) : (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
            {strip}
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-subtle motion-color group-hover:text-contrast">
              <span className="group-open:hidden">Who</span>
              <span className="hidden group-open:inline">Hide</span>
              <svg
                aria-hidden
                viewBox="0 0 12 12"
                className="h-3 w-3 transition-transform group-open:rotate-180"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2.5 4.5 6 8l3.5-3.5" />
              </svg>
            </span>
          </summary>
          <div className="mt-3">
            <AtlasDetails atlas={atlas} names={reputation.names} name={name} />
          </div>
        </details>
      )}
      {carried && share > LOADED_SHARE && (
        <p role="note" className="text-warning">
          Already carries the voices of {carried.members} of the {memberCount}{" "}
          members. Choosing someone else too keeps more people deciding.
        </p>
      )}
    </div>
  );
}
