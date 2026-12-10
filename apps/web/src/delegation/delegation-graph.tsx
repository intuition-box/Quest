import { useMemo, useState } from "react";

import {
  buildDelegationGraph,
  type GraphEdge,
  type GraphLink,
  type GraphNode,
} from "@intuition-box/core/delegation/delegation-graph";
import { formatEther } from "viem";

import { accountName, shortAddress } from "@/components/account-picker";
import { CURRENCY_SYMBOL } from "@/lib/constants";

/**
 * The delegation graph, drawn like the explainer's liquid voting scene:
 * wallets on the left, the delegates they hand their voice to in the next
 * columns, the ballot on the right. A wallet grows with the voices it can
 * cast. Hover, focus or click a wallet to follow its links and read them.
 *
 * Two kinds of link, told apart by colour and by dash: a delegation (the
 * owner hands on its own voice) and a relay (a delegate hands on a voice it
 * carries). Both colours are validated on the card surface.
 */
const DELEGATION = "#4DB38D";
const RELAY = "#8787F0";
const SURFACE = "#121212";

const eyebrow =
  "font-sans text-[11px] font-medium uppercase tracking-[0.14em] text-white/45";
const radius = (voices: number) => 9 + Math.sqrt(voices) * 5;

/** Cubic from one wallet to another: an S-curve, as lent votes are drawn in the explainer. */
function curve(x1: number, y1: number, x2: number, y2: number, bow = 0) {
  const mx = (x1 + x2) / 2;
  // `bow` pushes the middle of the curve down, so two links of one pair of wallets do not overlap
  return `M${x1},${y1} C${mx},${y1 + bow} ${mx},${y2 + bow} ${x2},${y2}`;
}

/** The point at `t` (0 to 1) of that curve, without bow: where a label sits, nearer the delegate, once the links have fanned out. */
function along(x1: number, y1: number, x2: number, y2: number, t: number) {
  const mx = (x1 + x2) / 2;
  const u = 1 - t;
  const at = (p0: number, p1: number, p2: number, p3: number) =>
    u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  return { x: at(x1, mx, mx, x2), y: at(y1, y1, y2, y2) };
}

const clip = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;
const day = (d: string | Date) =>
  new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** A share from 0 to 1 as a percentage, at most one decimal. */
const pct = (share: number) => `${Math.round(share * 1000) / 10} %`;

export function DelegationGraph({
  links,
  members,
  names,
  domainLabels,
  collectionId,
}: {
  links: readonly GraphLink[];
  members: readonly string[];
  /** lower-case address → display name */
  names: ReadonlyMap<string, string>;
  /** lower-case domain atom id → its label */
  domainLabels: Record<string, string>;
  /** lower-case id of the domain "every quest" */
  collectionId: string;
}) {
  const graph = useMemo(
    () => buildDelegationGraph(links, members),
    [links, members],
  );
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const active = hovered ?? pinned;

  const nodeOf = useMemo(
    () => new Map(graph.nodes.map((n) => [n.id, n])),
    [graph],
  );
  const nameOf = (a: string) =>
    accountName(names.get(a.toLowerCase())) ?? shortAddress(a);
  const domainOf = (l: GraphLink) =>
    !l.domainId
      ? "Unknown domain"
      : l.domainId.toLowerCase() === collectionId
        ? "Every quest"
        : domainLabels[l.domainId.toLowerCase()] || "One quest";
  const capOf = (l: GraphLink) =>
    l.capPerQuest === null
      ? "—"
      : `${formatEther(l.capPerQuest)} ${CURRENCY_SYMBOL}`;
  const expiryOf = (l: GraphLink) =>
    l.expiresAt === null
      ? "No expiry"
      : day(new Date(Number(l.expiresAt) * 1000));

  // one link's part of what its wallet delegates of its own voice, among the links shown
  const shareOf = (l: GraphLink) => {
    const total = links.reduce(
      (sum, o) =>
        o.kind === "delegation" && same(o.from, l.from)
          ? sum + (o.capPerQuest ?? 0n)
          : sum,
      0n,
    );
    return l.capPerQuest !== null && total > 0n
      ? Number((l.capPerQuest * 10_000n) / total) / 10_000
      : null;
  };
  const touches = (e: GraphEdge) =>
    active !== null && (e.from === active || e.to === active);
  const near = useMemo(() => {
    if (active === null) return null;
    const set = new Set([active]);
    for (const e of graph.edges)
      if (e.from === active || e.to === active) set.add(e.from).add(e.to);
    return set;
  }, [active, graph]);
  const dim = (id: string) => near !== null && !near.has(id);

  const memberCount = graph.nodes.filter((n) => n.member).length;
  const delegating = new Set(
    links
      .filter((l) => l.kind === "delegation")
      .map((l) => l.from.toLowerCase()),
  ).size;
  const delegates = graph.nodes.filter((n) => n.owners.length > 0).length;
  const relays = links.filter((l) => l.kind === "relay").length;
  const lastLayer = graph.columns.length - 2;
  const columnLabel = (layer: number) =>
    layer > lastLayer
      ? "ballot"
      : layer === 0
        ? "wallets"
        : layer === 1
          ? "delegates"
          : layer === 2
            ? "their delegates"
            : `hop ${layer}`;

  const selected = active ? nodeOf.get(active) : undefined;
  const outgoing = selected
    ? links.filter((l) => same(l.from, selected.id))
    : [];
  const incoming = selected ? links.filter((l) => same(l.to, selected.id)) : [];

  const label = (n: GraphNode) => {
    const carried = n.owners.length;
    return `${nameOf(n.id)}, ${n.member ? "member" : "not a member"}${carried ? `, can cast ${carried} other voice${carried > 1 ? "s" : ""}` : ""}${n.out ? `, delegates to ${n.out} wallet${n.out > 1 ? "s" : ""}` : ""}`;
  };
  const toggle = (id: string) => setPinned((p) => (p === id ? null : id));

  return (
    <div>
      <style>{`
        .dg-flow { stroke-dasharray: 1 16; animation: dg-flow 1.4s linear infinite; }
        @keyframes dg-flow { to { stroke-dashoffset: -17; } }
        @media (prefers-reduced-motion: reduce) { .dg-flow { display: none; } }
        .dg-node { cursor: pointer; outline: none; }
        .dg-node:focus-visible .dg-ring { stroke: #fff; stroke-opacity: 1; stroke-dasharray: none; }
        .dg-fade { transition: opacity 0.2s ease; }
      `}</style>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Wallets delegating", delegating],
            ["Delegates", delegates],
            ["Delegations", links.length - relays],
            ["Relays", relays],
          ] as const
        ).map(([k, v]) => (
          <div
            key={k}
            className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3"
          >
            <dt className={eyebrow}>{k}</dt>
            <dd className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
              {v}
            </dd>
          </div>
        ))}
      </dl>

      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-white/75">
        <li className="flex items-center gap-2">
          <svg width="28" height="8" aria-hidden>
            <line
              x1="0"
              y1="4"
              x2="28"
              y2="4"
              stroke={DELEGATION}
              strokeWidth="2"
            />
          </svg>
          Delegation: a wallet hands on its own voice; the wider the line, the
          larger its share
        </li>
        <li className="flex items-center gap-2">
          <svg width="28" height="8" aria-hidden>
            <line
              x1="0"
              y1="4"
              x2="28"
              y2="4"
              stroke={RELAY}
              strokeWidth="2"
              strokeDasharray="6 4"
            />
          </svg>
          Relay: a delegate hands on a voice it carries
        </li>
        <li className="flex items-center gap-2">
          <svg width="28" height="8" aria-hidden>
            <line
              x1="0"
              y1="4"
              x2="28"
              y2="4"
              stroke="#fff"
              strokeOpacity="0.3"
            />
          </svg>
          A member’s own vote
        </li>
        <li className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-white/90" aria-hidden />{" "}
          Member
        </li>
        <li className="flex items-center gap-2">
          <span
            className="h-3 w-3 rounded-full border border-dashed border-white/70"
            aria-hidden
          />{" "}
          Not a member
        </li>
      </ul>

      <div className="mt-3 overflow-x-auto">
        <svg
          viewBox={`0 0 ${graph.width} ${graph.height}`}
          className="block w-full min-w-[640px]"
          role="group"
          aria-label="Delegation graph. Each wallet is a button: focus one to read its links. The same links are in the table after the graph."
          onClick={() => setPinned(null)}
        >
          <g aria-hidden>
            {graph.columns.map((c) => (
              <text
                key={c.layer}
                x={c.x}
                y={graph.height - 8}
                textAnchor="middle"
                className="fill-white/35 font-mono text-[11px] tracking-widest uppercase"
              >
                {columnLabel(c.layer)}
              </text>
            ))}
          </g>

          {/* each member keeps a vote of its own: straight to the ballot */}
          <g aria-hidden>
            {graph.nodes
              .filter((n) => n.member)
              .map((n) => (
                <line
                  key={n.id}
                  x1={n.x}
                  y1={n.y}
                  x2={graph.ballot.x}
                  y2={graph.ballot.y}
                  stroke="#fff"
                  className="dg-fade"
                  strokeOpacity={
                    active === null ? 0.1 : n.id === active ? 0.45 : 0.04
                  }
                />
              ))}
          </g>

          <g aria-hidden fill="none">
            {graph.edges.map((e) => {
              const a = nodeOf.get(e.from);
              const b = nodeOf.get(e.to);
              if (!a || !b) return null;
              const on = active === null || touches(e);
              // a delegation is as wide as its share of what the wallet delegates: a 72 % link reads heavier than a 4 % one
              const weight = e.share === null ? 2 : 1.25 + 6.75 * e.share;
              const width = touches(e) ? 3 : 2;
              // a pair with both kinds gets two lines: the relay bows under the delegation
              const own = curve(a.x, a.y, b.x, b.y);
              const relayed = curve(a.x, a.y, b.x, b.y, e.delegation ? 26 : 0);
              return (
                <g
                  key={`${e.from}>${e.to}`}
                  className="dg-fade"
                  opacity={on ? 1 : 0.12}
                >
                  {e.relay && (
                    <path
                      d={relayed}
                      stroke={RELAY}
                      strokeWidth={width}
                      strokeDasharray="6 4"
                    />
                  )}
                  {e.delegation && (
                    <path
                      d={own}
                      stroke={DELEGATION}
                      strokeWidth={weight + (touches(e) ? 1 : 0)}
                      strokeLinecap="round"
                      strokeOpacity={0.85}
                    />
                  )}
                  {/* dots running toward the delegate: the direction of the link */}
                  {on && (
                    <path
                      d={e.delegation ? own : relayed}
                      stroke="#fff"
                      strokeWidth={
                        e.delegation
                          ? Math.min(Math.max(weight - 1, 1.5), 3)
                          : 3
                      }
                      strokeLinecap="round"
                      strokeOpacity={0.9}
                      className="dg-flow"
                    />
                  )}
                </g>
              );
            })}
          </g>

          {/* the share in figures, on the links of the wallet in focus: a pill drawn after every line, so none crosses it */}
          <g aria-hidden>
            {graph.edges.map((e) => {
              const a = nodeOf.get(e.from);
              const b = nodeOf.get(e.to);
              if (!a || !b || !touches(e) || e.share === null || e.share >= 1)
                return null;
              const at = along(a.x, a.y, b.x, b.y, 0.7);
              const label = pct(e.share);
              const w = label.length * 6.6 + 12;
              return (
                <g
                  key={`${e.from}>${e.to}`}
                  transform={`translate(${at.x},${at.y})`}
                >
                  <rect
                    x={-w / 2}
                    y={-9}
                    width={w}
                    height={18}
                    rx={9}
                    fill={SURFACE}
                    stroke={DELEGATION}
                    strokeWidth={1.25}
                  />
                  <text
                    dy="0.35em"
                    textAnchor="middle"
                    fill="#fff"
                    className="font-mono text-[11px] tabular-nums"
                  >
                    {label}
                  </text>
                </g>
              );
            })}
          </g>

          {graph.nodes.map((n) => {
            const carried = n.owners.length;
            const r = radius(carried);
            const first = n.layer === 0 && lastLayer > 0;
            return (
              <g
                key={n.id}
                className="dg-node dg-fade"
                opacity={dim(n.id) ? 0.25 : 1}
                tabIndex={0}
                role="button"
                aria-pressed={pinned === n.id}
                aria-label={label(n)}
                onPointerEnter={() => setHovered(n.id)}
                onPointerLeave={() => setHovered(null)}
                onFocus={() => setHovered(n.id)}
                onBlur={() => setHovered(null)}
                onClick={(ev) => {
                  ev.stopPropagation();
                  toggle(n.id);
                }}
                onKeyDown={(ev) => {
                  if (ev.key !== "Enter" && ev.key !== " ") return;
                  ev.preventDefault();
                  toggle(n.id);
                }}
              >
                {/* a hit area larger than the mark */}
                <circle cx={n.x} cy={n.y} r={r + 10} fill="transparent" />
                <circle
                  className="dg-ring"
                  cx={n.x}
                  cy={n.y}
                  r={r}
                  fill={n.member ? (carried ? DELEGATION : "#e9ece6") : SURFACE}
                  stroke={n.id === active || !n.member ? "#fff" : SURFACE}
                  strokeOpacity={n.member || n.id === active ? 1 : 0.7}
                  strokeWidth={2}
                  strokeDasharray={n.member ? undefined : "3 3"}
                />
                {carried > 0 && (
                  <text
                    x={n.x}
                    y={n.y}
                    dy="0.35em"
                    textAnchor="middle"
                    className={`font-mono text-[12px] font-semibold ${n.member ? "fill-black" : "fill-white"}`}
                  >
                    {carried + (n.member ? 1 : 0)}
                  </text>
                )}
                <text
                  x={first ? n.x - r - 8 : n.x}
                  y={first ? n.y : n.y - r - 8}
                  dy={first ? "0.35em" : 0}
                  textAnchor={first ? "end" : "middle"}
                  className="fill-white/80 text-[12px]"
                >
                  {clip(nameOf(n.id), first ? 14 : 20)}
                </text>
              </g>
            );
          })}

          <g aria-hidden>
            <rect
              x={graph.ballot.x - 34}
              y={graph.ballot.y - 34}
              width="68"
              height="68"
              rx="8"
              fill={SURFACE}
              stroke="#fff"
              strokeOpacity="0.8"
              strokeWidth="2"
            />
            <text
              x={graph.ballot.x}
              y={graph.ballot.y}
              dy="0.35em"
              textAnchor="middle"
              className="fill-white font-mono text-[22px] font-semibold"
            >
              {memberCount}
            </text>
            <text
              x={graph.ballot.x}
              y={graph.ballot.y + 54}
              textAnchor="middle"
              className="fill-white/50 text-[11px]"
            >
              members’ voices
            </text>
          </g>
        </svg>
      </div>

      <div
        className="mt-4 min-h-[7rem] rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm"
        aria-live="polite"
      >
        {!selected ? (
          <p className="text-white/55">
            Hover or focus a wallet to follow its links; click it to keep it
            selected. The number in a delegate is how many voices it can cast,
            its own included when it is a member.
          </p>
        ) : (
          <>
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-base font-semibold text-white">
                {nameOf(selected.id)}
              </span>
              <span className="font-mono text-xs text-white/45">
                {selected.id}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] ${selected.member ? "bg-ib-brand/15 text-ib-brand" : "bg-white/10 text-white/60"}`}
              >
                {selected.member ? "Member" : "Not a member"}
              </span>
            </p>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div>
                <p className={eyebrow}>Hands a voice to ({outgoing.length})</p>
                {outgoing.length === 0 ? (
                  <p className="mt-1.5 text-white/50">
                    Nobody: it votes itself.
                  </p>
                ) : (
                  <ul className="mt-1.5 space-y-1.5">
                    {outgoing.map((l, i) => (
                      <li key={i} className="text-white/80">
                        <span className="text-white">{nameOf(l.to)}</span>
                        {l.kind === "relay" && l.owner && (
                          <span className="text-white/55">
                            {" "}
                            (relays the voice of {nameOf(l.owner)})
                          </span>
                        )}
                        <span className="block text-xs text-white/50">
                          {l.kind === "delegation" &&
                            shareOf(l) !== null &&
                            `${pct(shareOf(l)!)} of what it delegates · `}
                          {domainOf(l)} · up to {capOf(l)} per quest ·{" "}
                          {expiryOf(l)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className={eyebrow}>
                  Can cast the voice of ({selected.owners.length})
                </p>
                {incoming.length === 0 ? (
                  <p className="mt-1.5 text-white/50">
                    Nobody delegates to it.
                  </p>
                ) : (
                  <ul className="mt-1.5 space-y-1.5">
                    {incoming.map((l, i) => (
                      <li key={i} className="text-white/80">
                        <span className="text-white">
                          {nameOf(l.owner ?? l.from)}
                        </span>
                        {l.kind === "relay" && (
                          <span className="text-white/55">
                            {" "}
                            (relayed by {nameOf(l.from)})
                          </span>
                        )}
                        <span className="block text-xs text-white/50">
                          {domainOf(l)} · up to {capOf(l)} per quest ·{" "}
                          {expiryOf(l)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <h2 className={`mt-8 ${eyebrow}`}>Every link ({links.length})</h2>
      <div className="mt-2 overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-xs text-white/45">
            <tr className="border-b border-white/10">
              {[
                "From",
                "To",
                "Kind",
                "Voice of",
                "Domain",
                "Cap per quest",
                "Expires",
                "Published",
              ].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {links.map((l, i) => (
              <tr
                key={i}
                className="border-b border-white/5 text-white/80 last:border-0"
              >
                <td className="px-3 py-2 text-white">{nameOf(l.from)}</td>
                <td className="px-3 py-2 text-white">{nameOf(l.to)}</td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        background: l.kind === "relay" ? RELAY : DELEGATION,
                      }}
                      aria-hidden
                    />
                    {l.kind === "relay" ? "Relay" : "Delegation"}
                  </span>
                </td>
                <td className="px-3 py-2">{l.owner ? nameOf(l.owner) : "—"}</td>
                <td className="px-3 py-2">{domainOf(l)}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{capOf(l)}</td>
                <td className="px-3 py-2">{expiryOf(l)}</td>
                <td className="px-3 py-2 text-white/55">
                  {day(l.publishedAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
